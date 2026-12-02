'use client'

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { applyThemeMode, readThemeMode, type ThemeMode } from '@/lib/theme'

const OPTIONS: Array<{ value: ThemeMode; label: string; hint: string }> = [
  { value: 'auto', label: '跟随系统', hint: '随设备外观自动切换' },
  { value: 'light', label: '浅色', hint: '始终使用象牙白界面' },
  { value: 'dark', label: '深色', hint: '始终使用炭黑界面' },
]

export function AppearanceForm() {
  const [mode, setMode] = useState<ThemeMode>('auto')
  const buttons = useRef<Array<HTMLButtonElement | null>>([])

  useEffect(() => {
    setMode(readThemeMode())
    const sync = () => setMode(readThemeMode())
    window.addEventListener('radar:theme', sync)
    return () => window.removeEventListener('radar:theme', sync)
  }, [])

  function choose(next: ThemeMode) {
    setMode(next)
    applyThemeMode(next)
  }

  function handleKeyDown(event: KeyboardEvent, index: number) {
    const keys = ['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp']
    if (!keys.includes(event.key)) return
    event.preventDefault()
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1 : -1
    const next = (index + step + OPTIONS.length) % OPTIONS.length
    const target = OPTIONS[next]
    if (!target) return
    choose(target.value)
    buttons.current[next]?.focus()
  }

  return (
    <div className="appearance-options" role="radiogroup" aria-label="界面主题">
      {OPTIONS.map((option, index) => {
        const checked = mode === option.value
        return (
          <button
            key={option.value}
            ref={(element) => {
              buttons.current[index] = element
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            tabIndex={checked ? 0 : -1}
            className="appearance-option"
            onClick={() => choose(option.value)}
            onKeyDown={(event) => handleKeyDown(event, index)}
          >
            <span className={`appearance-swatch swatch-${option.value}`} aria-hidden="true">
              <span className="appearance-swatch-bar" />
              <span className="appearance-swatch-body" />
            </span>
            <span className="appearance-copy">
              <strong>{option.label}</strong>
              <small>{option.hint}</small>
            </span>
          </button>
        )
      })}
    </div>
  )
}
