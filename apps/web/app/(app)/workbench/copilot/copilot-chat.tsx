'use client'

import { useEffect, useRef, useState } from 'react'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { Markdown } from '@/components/Markdown'

export interface CopilotMessageView {
  id: string
  role: 'user' | 'assistant'
  content: string
  model: string | null
}

const SUGGESTIONS = [
  '这周先做什么？',
  '我的项目最该补什么？',
  '帮我从接入建议里挑一个',
  '我的方向是不是太散了？',
  '把维护周报变成三天计划',
]

export function CopilotChat({
  threadId,
  initialMessages,
}: {
  threadId: number
  initialMessages: CopilotMessageView[]
}) {
  const [messages, setMessages] = useState(initialMessages)
  const [input, setInput] = useState('')
  const [pending, setPending] = useState(false)
  const [pendingSeconds, setPendingSeconds] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: 'end' })
  }, [messages, pending])

  useEffect(() => {
    if (!pending) {
      setPendingSeconds(0)
      return
    }
    const startedAt = Date.now()
    const timer = window.setInterval(() => {
      setPendingSeconds(Math.floor((Date.now() - startedAt) / 1000))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [pending])

  async function copyMessage(id: string, content: string) {
    try {
      await navigator.clipboard.writeText(content)
      setCopiedId(id)
      window.setTimeout(() => setCopiedId((current) => (current === id ? null : current)), 1400)
    } catch {
      setError('复制失败，请手动选择文本')
    }
  }

  async function send(text: string, options: { regenerate?: boolean } = {}) {
    const message = text.trim()
    if (!message || pending) return
    const previousAssistant = options.regenerate
      ? [...messages].reverse().find((item) => item.role === 'assistant') ?? null
      : null
    setInput('')
    setError(null)
    setPending(true)
    if (options.regenerate) {
      setMessages((previous) => {
        const next = [...previous]
        for (let index = next.length - 1; index >= 0; index -= 1) {
          if (next[index]?.role === 'assistant') {
            next.splice(index, 1)
            break
          }
        }
        return next
      })
    } else {
      setMessages((previous) => [
        ...previous,
        { id: `local-${Date.now()}`, role: 'user', content: message, model: null },
      ])
    }

    const assistantId = `local-${Date.now()}-a`
    try {
      const response = await fetch('/api/copilot', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ message, threadId, ...(options.regenerate ? { regenerate: true } : {}) }),
      })
      if (!response.ok || !response.body) {
        const data = (await response.json().catch(() => ({}))) as { error?: string }
        setError(data.error ?? '回答失败，请稍后再试')
        if (previousAssistant) {
          setMessages((previous) =>
            previous.some((item) => item.id === previousAssistant.id)
              ? previous
              : [...previous, previousAssistant],
          )
        }
        return
      }

      // 先把空的助手气泡挂上，随后逐段填充，让首字尽快出现。
      setMessages((previous) => [
        ...previous,
        { id: assistantId, role: 'assistant', content: '', model: null },
      ])

      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let streamed = ''
      let model: string | null = null
      let failed: string | null = null

      const handle = (event: string, data: string) => {
        let parsed: { delta?: string; content?: string; model?: string; error?: string }
        try {
          parsed = JSON.parse(data)
        } catch {
          return
        }
        if (event === 'delta' && parsed.delta) {
          streamed += parsed.delta
          setMessages((previous) =>
            previous.map((item) => (item.id === assistantId ? { ...item, content: streamed } : item)),
          )
        } else if (event === 'done') {
          streamed = parsed.content ?? streamed
          model = parsed.model ?? null
        } else if (event === 'error') {
          failed = parsed.error ?? '模型调用失败'
        }
      }

      const flush = (chunkEnd: boolean) => {
        let idx = buffer.indexOf('\n\n')
        while (idx !== -1) {
          const block = buffer.slice(0, idx)
          buffer = buffer.slice(idx + 2)
          let eventName = 'message'
          let data = ''
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim()
            else if (line.startsWith('data:')) data += line.slice(5).trim()
          }
          if (data) handle(eventName, data)
          idx = buffer.indexOf('\n\n')
        }
        if (chunkEnd && buffer.trim()) {
          // 末尾残缺块（极少见）：按单事件处理
          const block = buffer
          buffer = ''
          let eventName = 'message'
          let data = ''
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim()
            else if (line.startsWith('data:')) data += line.slice(5).trim()
          }
          if (data) handle(eventName, data)
        }
      }

      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        flush(false)
      }
      buffer += decoder.decode()
      flush(true)

      if (failed) {
        setMessages((previous) => previous.filter((item) => item.id !== assistantId))
        setError(failed)
        if (previousAssistant) {
          setMessages((previous) =>
            previous.some((item) => item.id === previousAssistant.id)
              ? previous
              : [...previous, previousAssistant],
          )
        }
        return
      }
      setMessages((previous) =>
        previous.map((item) =>
          item.id === assistantId ? { ...item, content: streamed, model } : item,
        ),
      )
    } finally {
      setPending(false)
    }
  }

  function regenerate() {
    const lastUser = [...messages].reverse().find((item) => item.role === 'user')
    if (lastUser) void send(lastUser.content, { regenerate: true })
  }

  const lastAssistantId = [...messages].reverse().find((item) => item.role === 'assistant')?.id

  return (
    <div className="copilot">
      <div className="copilot-thread">
        {messages.length === 0 ? (
          <div className="copilot-welcome">
            <p>我是你的项目搭档。</p>
            <p className="muted small">
              我读过你的维护项目、最新周报、接入建议和关注代理。可以直接问我现在最值得做什么。
            </p>
            <div className="copilot-suggestions">
              {SUGGESTIONS.map((suggestion) => (
                <button
                  type="button"
                  className="mode-chip"
                  key={suggestion}
                  onClick={() => void send(suggestion)}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((message) => (
            <div className={`copilot-message ${message.role}`} key={message.id}>
              <span className="copilot-role">{message.role === 'user' ? '你' : '雷达'}</span>
              <div className="copilot-bubble">
                {message.role === 'assistant' ? (
                  <Markdown content={message.content} />
                ) : (
                  message.content
                )}
                {message.role === 'assistant' && message.model ? (
                  <span className="copilot-model">{message.model}</span>
                ) : null}
                {message.role === 'assistant' ? (
                  <div className="copilot-message-actions">
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => void copyMessage(message.id, message.content)}
                    >
                      {copiedId === message.id ? '已复制' : '复制'}
                    </button>
                    {message.id === lastAssistantId ? (
                      <button
                        type="button"
                        className="link-button"
                        disabled={pending}
                        onClick={regenerate}
                      >
                        重新生成
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
          ))
        )}
        {pending ? (
          <div className="copilot-message assistant">
            <span className="copilot-role">雷达</span>
            <div className="copilot-bubble pending">
              正在看你的项目…
              {pendingSeconds >= 3 ? <span className="muted small"> {pendingSeconds}s</span> : null}
            </div>
          </div>
        ) : null}
        <div ref={bottomRef} />
      </div>

      {error ? <div className="notice">{error}</div> : null}

      <form
        className="copilot-form"
        onSubmit={(event) => {
          event.preventDefault()
          void send(input)
        }}
      >
        <textarea
          value={input}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey) {
              event.preventDefault()
              void send(input)
            }
          }}
          rows={2}
          maxLength={2000}
          placeholder="问它：这周先做什么？我该接入什么？我的项目有什么风险？"
        />
        <SubmitButton className="btn solid" disabled={pending || !input.trim()}>
          {pending ? '思考中…' : '发送'}
        </SubmitButton>
      </form>
    </div>
  )
}
