'use client'

import { useCallback, useEffect, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'

function safeFrom(raw: string | null): string | null {
  if (!raw) return null
  // 拒绝 HTML 实体形态的制表/换行，不依赖「React 属性不解实体、SSR 不可见」的隐含前提
  if (/&(?:tab|newline);|&#x0*9;|&#0*9;|&#x0*a;|&#0*10;/i.test(raw)) return null
  if (!raw.startsWith('/') || raw.startsWith('//') || raw.includes('\\')) return null
  for (const ch of raw) {
    const code = ch.codePointAt(0)!
    if (code <= 0x20 || (code >= 0x7f && code <= 0x9f)) return null
  }
  return raw
}

export function ReadonlyNotice() {
  const params = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const [visible, setVisible] = useState(false)
  const from = visible ? safeFrom(params.get('from')) : null

  useEffect(() => {
    if (params.get('demo') !== 'readonly') return

    setVisible(true)
    const next = new URLSearchParams(params.toString())
    next.delete('demo')
    const query = next.toString()
    router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false })
  }, [params, pathname, router])

  const dismiss = useCallback(() => {
    setVisible(false)
    const url = new URL(window.location.href)
    if (!url.searchParams.has('demo') && !url.searchParams.has('from')) return
    url.searchParams.delete('demo')
    url.searchParams.delete('from')
    window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
  }, [])

  useEffect(() => {
    if (!visible) return
    const timer = window.setTimeout(dismiss, 4200)
    return () => window.clearTimeout(timer)
  }, [visible, dismiss])

  if (!visible) return null

  return (
    <div className="query-toast readonly-toast" role="status">
      <span>
        演示账号为只读模式，写操作已禁用。
        {from && (
          <a href={from} className="link-button">
            {' '}
            返回来源页
          </a>
        )}
      </span>
      <button type="button" className="query-toast-close" onClick={dismiss} aria-label="关闭提示">
        ×
      </button>
    </div>
  )
}
