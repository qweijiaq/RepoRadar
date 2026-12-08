import { afterEach, describe, expect, it, vi } from 'vitest'
import { streamChatCompletion } from '../../src/llm.js'
import type { LlmConfig } from '../../src/config.js'

const baseConfig: LlmConfig = {
  providerId: 'test',
  protocol: 'openai',
  baseUrl: 'https://llm.example.test/v1',
  apiKey: 'sk-test',
  model: 'test-model',
  embeddingModel: 'text-embedding-3-small',
}

function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } })
}

describe('streamChatCompletion (openai)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('streams deltas in order and returns the joined text', async () => {
    const body = [
      'data: {"choices":[{"delta":{"content":"你好"}}]}\n\n',
      'data: {"choices":[{"delta":{"content":"，世界"}}]}\n\n',
      'data: [DONE]\n\n',
    ]
    vi.stubGlobal('fetch', vi.fn(async () => sseResponse(body)))
    const deltas: string[] = []
    const result = await streamChatCompletion(baseConfig, [{ role: 'user', content: 'hi' }], (d) => deltas.push(d))
    expect(deltas).toEqual(['你好', '，世界'])
    expect(result.text).toBe('你好，世界')
    expect(result.model).toBe('test-model')
  })

  it('sends stream:true to the provider', async () => {
    const fetchMock = vi.fn(async () =>
      sseResponse(['data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n']),
    )
    vi.stubGlobal('fetch', fetchMock)
    await streamChatCompletion(baseConfig, [{ role: 'user', content: 'hi' }], () => undefined)
    const init = (fetchMock.mock.calls[0] as unknown[])[1] as RequestInit
    expect(JSON.parse(String(init.body))).toMatchObject({ stream: true, model: 'test-model' })
  })

  it('splits an SSE event that arrives across arbitrary byte boundaries', async () => {
    // 同一个事件被切成多段到达，解析器必须等 \n\n 再处理
    const body = ['data: {"choices":[{"del', 'ta":{"content":"分片"}}]}\n', '\ndata: [DONE]\n\n']
    vi.stubGlobal('fetch', vi.fn(async () => sseResponse(body)))
    const deltas: string[] = []
    const result = await streamChatCompletion(baseConfig, [{ role: 'user', content: 'hi' }], (d) => deltas.push(d))
    expect(deltas).toEqual(['分片'])
    expect(result.text).toBe('分片')
  })

  it('handles anthropic SSE (content_block_delta) shape', async () => {
    const anthropicConfig: LlmConfig = { ...baseConfig, protocol: 'anthropic', baseUrl: 'https://llm.example.test' }
    const body = [
      'event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":12}}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"你好"}}\n\n',
      'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":" Anthropic"}}\n\n',
      'event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":7}}\n\n',
    ]
    vi.stubGlobal('fetch', vi.fn(async () => sseResponse(body)))
    const deltas: string[] = []
    const result = await streamChatCompletion(anthropicConfig, [{ role: 'user', content: 'hi' }], (d) => deltas.push(d))
    expect(deltas).toEqual(['你好', ' Anthropic'])
    expect(result.text).toBe('你好 Anthropic')
  })

  it('throws when the provider returns a non-200', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })))
    await expect(
      streamChatCompletion(baseConfig, [{ role: 'user', content: 'hi' }], () => undefined),
    ).rejects.toThrow(/500/)
  })

  it('throws when the stream ends with no content', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => sseResponse(['data: [DONE]\n\n'])))
    await expect(
      streamChatCompletion(baseConfig, [{ role: 'user', content: 'hi' }], () => undefined),
    ).rejects.toThrow('LLM 返回内容为空')
  })
})
