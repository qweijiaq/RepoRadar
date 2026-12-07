'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Icon } from '@/components/ui/icon'

export interface QueryToastConfig {
  paramKey?: string
  code: string | null | undefined
  messages: Record<string, string>
  tone?: 'error' | 'success'
  tones?: Record<string, 'error' | 'success'>
  duration?: number
}

export function QueryToast({
  code,
  paramKey = 'error',
  messages,
  tone = 'error',
  tones,
  duration = 5000,
}: QueryToastConfig) {
  const [phase, setPhase] = useState<'hidden' | 'shown' | 'leaving'>('hidden')
  const remaining = useRef(duration)
  const timer = useRef<number | null>(null)
  const resolvedTone = code ? (tones?.[code] ?? tone) : tone

  const clear = useCallback(() => {
    if (timer.current) window.clearTimeout(timer.current)
    timer.current = null
  }, [])

  const dismiss = useCallback(() => {
    clear()
    setPhase('leaving')
  }, [clear])

  useEffect(() => {
    const message = code ? messages[code] : undefined
    if (!message) {
      setPhase('hidden')
      return
    }

    const url = new URL(window.location.href)
    if (url.searchParams.has(paramKey)) {
      url.searchParams.delete(paramKey)
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
    }

    remaining.current = duration
    setPhase('shown')
    clear()
    timer.current = window.setTimeout(() => setPhase('leaving'), remaining.current)
    return clear
  }, [code, messages, paramKey, duration, clear])

  useEffect(() => {
    if (phase !== 'leaving') return
    const end = window.setTimeout(() => setPhase('hidden'), 220)
    return () => window.clearTimeout(end)
  }, [phase])

  // 悬停暂停：把已过去的时间从预算里扣掉，离开后按剩余时间继续
  const onPointerEnter = () => {
    if (phase !== 'shown') return
    clear()
  }
  const onPointerLeave = () => {
    if (phase !== 'shown') return
    remaining.current = Math.max(1200, remaining.current)
    clear()
    timer.current = window.setTimeout(() => setPhase('leaving'), remaining.current)
  }

  const message = code ? messages[code] : undefined
  if (phase === 'hidden' || !message) return null

  return (
    <div
      className={`query-toast ${resolvedTone}${phase === 'leaving' ? ' is-leaving' : ''}`}
      role="status"
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      <span className="query-toast-icon" aria-hidden="true">
        <Icon name={resolvedTone === 'success' ? 'check' : 'alert'} size={16} />
      </span>
      <span>{message}</span>
      <button
        type="button"
        className="query-toast-close"
        onClick={dismiss}
        aria-label="关闭提示"
      >
        <Icon name="x" size={14} />
      </button>
    </div>
  )
}

export function QueryToastGroup({ toasts }: { toasts: QueryToastConfig[] }) {
  return (
    <div className="query-toast-stack">
      {toasts.map((toast) => (
        <QueryToast key={`${toast.paramKey ?? 'error'}:${toast.code ?? ''}`} {...toast} />
      ))}
    </div>
  )
}
