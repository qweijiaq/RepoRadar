'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { useFocusTrap } from '@/lib/use-focus-trap'

export interface MobileNavItem {
  href: string
  label: string
  badge?: string
  prefixes?: string[]
}

function matches(prefixes: string[], pathname: string): boolean {
  return prefixes.some(
    (prefix) => pathname === prefix || (prefix !== '/' && pathname.startsWith(`${prefix}/`)),
  )
}

/**
 * 窄屏导航：头只留 品牌 · 菜单；其余入口收进底部 sheet。
 * sheet 自己按 pathname + 前缀表算 active，避免和桌面导航两套逻辑漂移。
 */
export function MobileNav({
  primary,
  utilities,
  user,
  signOut,
  appearance,
}: {
  primary: MobileNavItem[]
  utilities: MobileNavItem[]
  user: string | null
  signOut: React.ReactNode
  appearance?: React.ReactNode
}) {
  const [open, setOpen] = useState(false)
  const panelRef = useRef<HTMLDivElement>(null)
  const pathname = usePathname()

  useFocusTrap(open, panelRef, () => setOpen(false))

  useEffect(() => {
    setOpen(false)
  }, [pathname])

  useEffect(() => {
    if (!open) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [open])

  const isActive = (item: MobileNavItem) =>
    matches(item.prefixes ?? [item.href], pathname ?? '')

  return (
    <>
      <button
        type="button"
        className="icon-btn mobile-nav-trigger"
        aria-label="打开导航菜单"
        aria-expanded={open}
        aria-controls="mobile-nav-sheet"
        onClick={() => setOpen(true)}
      >
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M4.5 7h15M4.5 12h15M4.5 17h15" />
        </svg>
      </button>

      {open && (
        <div className="mobile-nav-scrim" onClick={() => setOpen(false)} aria-hidden="true">
          <div
            id="mobile-nav-sheet"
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
              {primary.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className={isActive(item) ? 'mobile-nav-link active' : 'mobile-nav-link'}
                  aria-current={isActive(item) ? 'page' : undefined}
                >
                  <span>{item.label}</span>
                  {item.badge ? <span className="nav-badge">{item.badge}</span> : null}
                </Link>
              ))}
            </nav>

            {utilities.length > 0 && (
              <>
                <p className="mobile-nav-label">工具</p>
                <nav className="mobile-nav-links" aria-label="工具入口">
                  {utilities.map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={isActive(item) ? 'mobile-nav-link active' : 'mobile-nav-link'}
                      aria-current={isActive(item) ? 'page' : undefined}
                    >
                      <span>{item.label}</span>
                      {item.badge ? <span className="nav-badge">{item.badge}</span> : null}
                    </Link>
                  ))}
                </nav>
              </>
            )}

            <div className="mobile-nav-foot">
              {user ? <span className="nav-user">{user}</span> : null}
              <div className="mobile-nav-foot-actions">
                {appearance}
                {signOut}
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
