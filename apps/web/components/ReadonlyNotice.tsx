'use client'

import { useCallback, useEffect, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'

function safeFrom(raw: string | null): string | null {
  if (!raw) return null
  return raw.startsWith('/') && !raw.startsWith('//') && !/[\\\s\x00-\x1f]/.test(raw)
    ? raw
    : null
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
