'use client'

import { useEffect, useState } from 'react'
import { applyThemeMode, readThemeMode, resolveTheme, type ResolvedTheme } from '@/lib/theme'

export function ThemeToggle({ compact = false }: { compact?: boolean }) {
  const [theme, setTheme] = useState<ResolvedTheme>('light')

  useEffect(() => {
    const sync = () => setTheme(resolveTheme(readThemeMode()))
    sync()
    window.addEventListener('radar:theme', sync)

    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const onSystemChange = () => {
      if (readThemeMode() === 'auto') sync()
    }
    media.addEventListener('change', onSystemChange)

    return () => {
      window.removeEventListener('radar:theme', sync)
      media.removeEventListener('change', onSystemChange)
    }
  }, [])

  function toggle() {
    const next = theme === 'dark' ? 'light' : 'dark'
    setTheme(applyThemeMode(next))
  }

  const nextLabel = theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'

  return (
    <button
      type="button"
      className={compact ? 'theme-toggle compact' : 'theme-toggle'}
      onClick={toggle}
      aria-label={nextLabel}
      title={nextLabel}
    >
      {theme === 'dark' ? (
        <svg
          viewBox="0 0 24 24"
          width="14"
          height="14"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        >
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M4.9 4.9l1.8 1.8M17.3 17.3l1.8 1.8M19.1 4.9l-1.8 1.8M6.7 17.3l-1.8 1.8" />
        </svg>
      ) : (
        <svg
          viewBox="0 0 24 24"
          width="14"
          height="14"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.6"
        >
          <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" />
        </svg>
      )}
      {compact ? null : <span>{theme === 'dark' ? '浅色' : '深色'}</span>}
    </button>
  )
}
