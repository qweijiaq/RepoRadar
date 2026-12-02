'use client'

import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useRouter } from 'next/navigation'
import { createPortal } from 'react-dom'
import { useFocusTrap } from '@/lib/use-focus-trap'

interface SearchResult {
  fullName: string
  url: string
  summary: string
  language: string | null
  stars: number
}

interface CommandItem {
  key: string
  label: string
  hint?: string
  href: string
}

const ACTIONS: CommandItem[] = [
  { key: 'feed', label: '雷达', hint: '今日推荐', href: '/feed' },
  { key: 'daily', label: '每日雷达', hint: '每日飙升榜 Top10', href: '/daily' },
  { key: 'workbench', label: '工作台', hint: '维护、接入、关注和周报', href: '/workbench' },
  { key: 'integrations', label: '接入', hint: 'GitHub App 与仓库接入', href: '/workbench/integrations' },
  { key: 'copilot', label: '问雷达', hint: 'AI 助手问答', href: '/workbench/copilot' },
  { key: 'library', label: '建议库', hint: '历史推荐按库汇总', href: '/library' },
  { key: 'repos', label: '仓库', hint: '管理 GitHub 仓库', href: '/repos' },
  { key: 'collections', label: '收藏集', hint: '你的收藏', href: '/feed?tab=collections' },
  { key: 'teams', label: '团队', hint: '共享收藏集与团队周报', href: '/teams' },
  { key: 'discover', label: '发现', hint: '一句话跨仓库召回候选', href: '/discover' },
  { key: 'trends', label: '趋势', hint: 'star 增长与主题动量', href: '/trends' },
  { key: 'tasks', label: '任务', hint: '后台 AI 任务进度与重试', href: '/tasks' },
  { key: 'inbox', label: '收件箱', hint: '版本更新与动态', href: '/inbox' },
  { key: 'more', label: '更多', hint: '全部功能入口', href: '/more' },
  { key: 'settings', label: '设置', hint: '模型与口味', href: '/settings' },
]

export function CommandPalette({ compact = false }: { compact?: boolean }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<SearchResult[]>([])
  const [loading, setLoading] = useState(false)
  const [active, setActive] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)

  useEffect(() => setMounted(true), [])
  useFocusTrap(open, panelRef, () => setOpen(false))

  useEffect(() => {
    function onKeyDown(event: globalThis.KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        setOpen((current) => !current)
      }
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])

  useEffect(() => {
    if (!open) return
    setQuery('')
    setResults([])
    setActive(0)
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30)
    return () => window.clearTimeout(timer)
  }, [open])

  useEffect(() => {
    if (!open) return
    const value = query.trim()
    if (!value) {
      setResults([])
      setLoading(false)
      return
    }

    const controller = new AbortController()
    setLoading(true)
    const timer = window.setTimeout(() => {
      void runSearch()
    }, 160)

    async function runSearch(): Promise<void> {
      try {
        const response = await fetch(`/api/search?q=${encodeURIComponent(value)}`, {
          signal: controller.signal,
        })
        if (!response.ok) {
          setResults([])
          return
        }
        const data = (await response.json()) as { results?: SearchResult[] }
        setResults(data.results ?? [])
      } catch {
        // 请求被取消或失败时保留空结果
      } finally {
        setLoading(false)
      }
    }

    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [query, open])

  const actionItems = ACTIONS.filter((action) => {
    const value = query.trim().toLowerCase()
    return !value || action.label.includes(query.trim()) || action.key.includes(value)
  })
  const items: CommandItem[] = [
    ...actionItems,
    ...results.map((result) => ({
      key: result.fullName,
      label: result.fullName,
      hint: `${result.language ?? '未知语言'} · ★ ${result.stars.toLocaleString('en-US')}`,
      href: result.url,
    })),
  ]

  useEffect(() => setActive(0), [query, results.length])

  function go(item: CommandItem | undefined) {
    if (!item) return
    setOpen(false)
    router.push(item.href)
  }

  function onInputKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') {
      event.preventDefault()
      setActive((index) => Math.min(items.length - 1, index + 1))
    } else if (event.key === 'ArrowUp') {
      event.preventDefault()
      setActive((index) => Math.max(0, index - 1))
    } else if (event.key === 'Enter') {
      event.preventDefault()
      go(items[active])
    } else if (event.key === 'Escape') {
      setOpen(false)
    }
  }

  return (
    <>
      <button
        type="button"
        className={compact ? 'icon-button search-trigger compact' : 'search-trigger'}
        onClick={() => setOpen(true)}
        aria-label="搜索（⌘K）"
        title="搜索（⌘K）"
      >
        {compact ? (
          <svg
            viewBox="0 0 24 24"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
          >
            <circle cx="11" cy="11" r="6.5" />
            <path d="m16 16 4 4" />
          </svg>
        ) : (
          <>
            搜索 <kbd>⌘K</kbd>
          </>
        )}
      </button>

      {mounted && open
        ? createPortal(
            <div
              className="command-scrim"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) setOpen(false)
              }}
            >
              <div
                ref={panelRef}
                className="command-panel"
                role="dialog"
                aria-modal="true"
                aria-label="搜索"
                tabIndex={-1}
              >
                <input
                  ref={inputRef}
                  className="command-input"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={onInputKeyDown}
                  placeholder="搜索仓库、页面…"
                  autoComplete="off"
                  spellCheck={false}
                />

                <div className="command-list" role="listbox">
                  {loading ? <p className="command-hint">搜索中…</p> : null}
                  {!loading && items.length === 0 ? (
                    <p className="command-hint">没有匹配结果</p>
                  ) : null}
                  {items.map((item, index) => (
                    <button
                      key={`${item.key}-${index}`}
                      type="button"
                      role="option"
                      aria-selected={index === active}
                      className={index === active ? 'command-item active' : 'command-item'}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => go(item)}
                    >
                      <span>{item.label}</span>
                      {item.hint ? <span className="command-meta">{item.hint}</span> : null}
                    </button>
                  ))}
                </div>

                <p className="command-hint">↑↓ 选择 · ↵ 打开 · esc 关闭</p>
              </div>
            </div>,
            document.body,
          )
        : null}
    </>
  )
}
