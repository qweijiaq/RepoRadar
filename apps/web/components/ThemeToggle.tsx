'use client'

import { useEffect, useState } from 'react'
import { Icon } from '@/components/ui/icon'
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
      <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={14} />
      {compact ? null : <span>{theme === 'dark' ? '浅色' : '深色'}</span>}
    </button>
  )
}
