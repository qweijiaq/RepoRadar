'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { useFocusTrap } from '@/lib/use-focus-trap'

export interface PublicNavItem {
  href: string
  label: string
  external?: boolean
}

/**
 * 公开页（首页/隐私/条款）的窄屏菜单。锚点链接在 sheet 内点击后需要
 * 等 body 滚动锁释放再跳转，否则 iOS 上锚点定位会偏。
 */
export function PublicMobileNav({ items }: { items: PublicNavItem[] }) {
  const [open, setOpen] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  useFocusTrap(open, panelRef, () => setOpen(false))

  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [open])

  return (
    <>
      <button
        type="button"
        className="icon-btn mobile-nav-trigger"
        aria-label="打开导航菜单"
        aria-expanded={open}
        aria-controls="public-nav-sheet"
        onClick={() => setOpen(true)}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M4.5 7h15M4.5 12h15M4.5 17h15" />
        </svg>
      </button>

      {open && (
        <div className="mobile-nav-scrim" onClick={() => setOpen(false)} aria-hidden="true">
          <div
            id="public-nav-sheet"
            className="mobile-nav-sheet"
            role="dialog"
            tabIndex={-1}
            aria-modal="true"
            aria-label="导航"
            ref={panelRef}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mobile-nav-head">
              <span className="eyebrow">导航</span>
              <button
                type="button"
                className="icon-btn"
                aria-label="关闭导航菜单"
                onClick={() => setOpen(false)}
              >
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                  <path d="M6 6l12 12M18 6 6 18" />
                </svg>
              </button>
            </div>

            <nav className="mobile-nav-links" aria-label="主导航">
              {items.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="mobile-nav-link"
                  target={item.external ? '_blank' : undefined}
                  rel={item.external ? 'noreferrer' : undefined}
                  onClick={() => setOpen(false)}
                >
                  <span>{item.label}</span>
                </Link>
              ))}
            </nav>
          </div>
        </div>
      )}
    </>
  )
}
