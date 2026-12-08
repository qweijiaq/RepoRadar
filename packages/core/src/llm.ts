import type { LlmConfig } from './config.js'
import { recordLlmUsage } from './usage.js'

function trimSlash(url: string): string {
  return url.replace(/\/+$/, '')
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

export interface ChatOptions {
  temperature?: number
  maxTokens?: number
  /** 要求 OpenAI 兼容接口返回 JSON 对象；不支持时会自动降级重试 */
  jsonMode?: boolean
  /** 外部取消信号，与默认 60 秒超时合并生效 */
  signal?: AbortSignal
}

function callSignal(signal?: AbortSignal): AbortSignal {
  const timeout = AbortSignal.timeout(60_000)
  return signal ? AbortSignal.any([signal, timeout]) : timeout
}

export async function chatCompletion(
  config: LlmConfig,
  messages: ChatMessage[],
  options: ChatOptions = {},
): Promise<string> {
  if (config.protocol === 'anthropic') {
    return anthropicChatCompletion(config, messages, options)
  }
  return openAiChatCompletion(config, messages, options)
}

async function openAiChatCompletion(
  config: LlmConfig,
  messages: ChatMessage[],
  options: ChatOptions,
  useJsonMode = true,
): Promise<string> {
  const startedAt = Date.now()
  const response = await fetch(`${trimSlash(config.baseUrl)}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      messages,
      temperature: options.temperature ?? 0.2,
      ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
      ...(options.jsonMode && useJsonMode ? { response_format: { type: 'json_object' } } : {}),
    }),
    signal: callSignal(options.signal),
  })
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500)
    // 部分 OpenAI 兼容服务不支持 response_format，降级后重试一次
    if (
      options.jsonMode &&
      useJsonMode &&
      (response.status === 400 || response.status === 422) &&
      /response_format|json_object|json mode/i.test(detail)
    ) {
      return openAiChatCompletion(config, messages, options, false)
    }
    throw new Error(`LLM API ${response.status}: ${detail.slice(0, 300)}`)
  }
  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | null; reasoning_content?: string | null } }>
    usage?: { prompt_tokens?: number; completion_tokens?: number }
  }
  const message = data.choices?.[0]?.message
  const content = message?.content || message?.reasoning_content
  if (!content) throw new Error('LLM 返回内容为空')
  recordLlmUsage({
    providerId: config.providerId ?? null,
    model: config.model,
    promptTokens: data.usage?.prompt_tokens ?? 0,
    completionTokens: data.usage?.completion_tokens ?? 0,
    latencyMs: Date.now() - startedAt,
  })
  return content
}

async function anthropicChatCompletion(
  config: LlmConfig,
  messages: ChatMessage[],
  options: ChatOptions,
): Promise<string> {
  const base = trimSlash(config.baseUrl)
  const url = base.endsWith('/v1') ? `${base}/messages` : `${base}/v1/messages`
  const system = messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n\n')

  const startedAt = Date.now()
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': config.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: options.maxTokens ?? 4096,
      temperature: options.temperature ?? 0.2,
      ...(system ? { system } : {}),
      messages: messages
        .filter((message) => message.role !== 'system')
        .map((message) => ({ role: message.role, content: message.content })),
    }),
    signal: callSignal(options.signal),
  })
  if (!response.ok) {
    throw new Error(`LLM API ${response.status}: ${(await response.text()).slice(0, 300)}`)
  }
  const data = (await response.json()) as {
    content?: Array<{ type?: string; text?: string }>
    usage?: { input_tokens?: number; output_tokens?: number }
  }
  const content = (data.content ?? [])
    .filter((block) => block.type === 'text' && block.text)
    .map((block) => block.text)
    .join('\n')
  if (!content) throw new Error('LLM 返回内容为空')
  recordLlmUsage({
    providerId: config.providerId ?? 'anthropic',
    model: config.model,
    promptTokens: data.usage?.input_tokens ?? 0,
    completionTokens: data.usage?.output_tokens ?? 0,
    latencyMs: Date.now() - startedAt,
  })
  return content
}

export interface ChatStreamResult {
  text: string
  model: string
}

/**
 * 流式补全：按 OpenAI `stream:true` / Anthropic SSE 的增量回调逐段产出文本。
 * 与 chatCompletion 共用同一套超时与用量记录；调用方负责把文本转发给前端。
 * 当上游不支持流式或返回非 200 时抛错，由调用方决定是否回退到非流式。
 */
export async function streamChatCompletion(
  config: LlmConfig,
  messages: ChatMessage[],
  onDelta: (delta: string) => void,
  options: ChatOptions = {},
): Promise<ChatStreamResult> {
  if (config.protocol === 'anthropic') {
    return anthropicStream(config, messages, onDelta, options)
  }
  return openAiStream(config, messages, onDelta, options)
}

async function openAiStream(
  config: LlmConfig,
  messages: ChatMessage[],
  onDelta: (delta: string) => void,
  options: ChatOptions,
): Promise<ChatStreamResult> {
  const startedAt = Date.now()
  const response = await fetch(`${trimSlash(config.baseUrl)}/chat/completions`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model,
      messages,
      temperature: options.temperature ?? 0.2,
      ...(options.maxTokens ? { max_tokens: options.maxTokens } : {}),
      stream: true,
    }),
    signal: callSignal(options.signal),
  })
  if (!response.ok || !response.body) {
    const detail = response.body ? (await response.text()).slice(0, 300) : `HTTP ${response.status}`
    if (response.ok) {
      // 200 但没有 body：极少数兼容服务如此，回退非流式。
      const text = await chatCompletion(config, messages, options)
      onDelta(text)
      return { text, model: config.model }
    }
    throw new Error(`LLM API ${response.status}: ${detail}`)
  }

  let text = ''
  let promptTokens = 0
  let completionTokens = 0
  await readSse(response.body, (event) => {
    if (event === '[DONE]') return
    let parsed: {
      choices?: Array<{ delta?: { content?: string | null } }>
      usage?: { prompt_tokens?: number; completion_tokens?: number }
    }
    try {
      parsed = JSON.parse(event)
    } catch {
      return
    }
    const delta = parsed.choices?.[0]?.delta?.content
    if (delta) {
      text += delta
      onDelta(delta)
    }
    if (parsed.usage) {
      promptTokens = parsed.usage.prompt_tokens ?? promptTokens
      completionTokens = parsed.usage.completion_tokens ?? completionTokens
    }
  })
  if (!text) throw new Error('LLM 返回内容为空')
  recordLlmUsage({
    providerId: config.providerId ?? null,
    model: config.model,
    promptTokens,
    completionTokens,
    latencyMs: Date.now() - startedAt,
  })
  return { text, model: config.model }
}

async function anthropicStream(
  config: LlmConfig,
  messages: ChatMessage[],
  onDelta: (delta: string) => void,
  options: ChatOptions,
): Promise<ChatStreamResult> {
  const base = trimSlash(config.baseUrl)
  const url = base.endsWith('/v1') ? `${base}/messages` : `${base}/v1/messages`
  const system = messages
    .filter((message) => message.role === 'system')
    .map((message) => message.content)
    .join('\n\n')
  const startedAt = Date.now()
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': config.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: config.model,
      max_tokens: options.maxTokens ?? 4096,
      temperature: options.temperature ?? 0.2,
      ...(system ? { system } : {}),
      stream: true,
      messages: messages
        .filter((message) => message.role !== 'system')
        .map((message) => ({ role: message.role, content: message.content })),
    }),
    signal: callSignal(options.signal),
  })
  if (!response.ok || !response.body) {
    if (response.ok) {
      const text = await anthropicChatCompletion(config, messages, options)
      onDelta(text)
      return { text, model: config.model }
    }
    throw new Error(`LLM API ${response.status}: ${(await response.text()).slice(0, 300)}`)
  }

  let text = ''
  let promptTokens = 0
  let completionTokens = 0
  await readSse(response.body, (event, typeHint) => {
    // Anthropic 的事件名在 data 之前的 "event:" 行里；这里同时解析 data 内的 type。
    if (typeHint === 'message_start') return
    let parsed: {
      type?: string
      delta?: { type?: string; text?: string; input_tokens?: number; output_tokens?: number }
      message?: { usage?: { input_tokens?: number } }
      usage?: { input_tokens?: number; output_tokens?: number }
    }
    try {
      parsed = JSON.parse(event)
    } catch {
      return
    }
    if (parsed.type === 'message_start' && parsed.message?.usage?.input_tokens) {
      promptTokens = parsed.message.usage.input_tokens
    }
    if (parsed.type === 'content_block_delta' && parsed.delta?.type === 'text_delta' && parsed.delta.text) {
      text += parsed.delta.text
      onDelta(parsed.delta.text)
    }
    if (parsed.type === 'message_delta' && parsed.usage?.output_tokens) {
      completionTokens = parsed.usage.output_tokens
    }
  })
  if (!text) throw new Error('LLM 返回内容为空')
  recordLlmUsage({
    providerId: config.providerId ?? 'anthropic',
    model: config.model,
    promptTokens,
    completionTokens,
    latencyMs: Date.now() - startedAt,
  })
  return { text, model: config.model }
}

/** 解析 SSE：按空行切事件块，回调每个 data 负载与（可选的）event 名。 */
async function readSse(
  body: ReadableStream<Uint8Array>,
  onEvent: (data: string, eventName: string | undefined) => void,
): Promise<void> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  let eventName: string | undefined
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    let index = buffer.indexOf('\n\n')
    while (index !== -1) {
      const chunk = buffer.slice(0, index)
      buffer = buffer.slice(index + 2)
      let data = ''
      for (const line of chunk.split('\n')) {
        if (line.startsWith('event:')) eventName = line.slice(6).trim()
        else if (line.startsWith('data:')) data += line.slice(5).trim()
      }
      if (data) onEvent(data, eventName)
      eventName = undefined
      index = buffer.indexOf('\n\n')
    }
  }
}

export async function embedText(config: LlmConfig, input: string): Promise<number[] | null> {
  if (config.protocol === 'anthropic' || !config.embeddingModel?.trim()) return null
  try {
    const response = await fetch(`${trimSlash(config.baseUrl)}/embeddings`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify({ model: config.embeddingModel, input }),
      signal: AbortSignal.timeout(30_000),
    })
    if (!response.ok) return null
    const data = (await response.json()) as { data?: Array<{ embedding?: number[] }> }
    return data.data?.[0]?.embedding ?? null
  } catch {
    return null
  }
}
