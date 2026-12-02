'use client'

import { useEffect, useState } from 'react'
import { NavLink } from '@/components/NavLink'

interface JobSummary {
  id: number
  status: 'queued' | 'running' | 'succeeded' | 'failed'
  title: string
}

const BASE_INTERVAL = 5000
const MAX_INTERVAL = 60000

export function JobsIndicator({ compact = false }: { compact?: boolean }) {
  const [jobs, setJobs] = useState<JobSummary[]>([])

  useEffect(() => {
    let cancelled = false
    let timer = 0
    let delay = BASE_INTERVAL

    async function load() {
      if (document.visibilityState !== 'visible') return
      try {
        const response = await fetch('/api/jobs', { cache: 'no-store' })
        if (!response.ok) throw new Error(`jobs poll failed: ${response.status}`)
        const data = (await response.json()) as { jobs?: JobSummary[] }
        if (cancelled) return
        setJobs(data.jobs ?? [])
        delay = BASE_INTERVAL
      } catch {
        if (cancelled) return
        setJobs([])
        delay = Math.min(delay * 2, MAX_INTERVAL)
      }
      if (!cancelled) timer = window.setTimeout(() => void load(), delay)
    }

    function onVisibilityChange(): void {
      if (document.visibilityState !== 'visible') return
      window.clearTimeout(timer)
      delay = BASE_INTERVAL
      void load()
    }

    void load()
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [])

  const active = jobs.filter((job) => job.status === 'queued' || job.status === 'running').length

  return (
    <NavLink
      href="/tasks"
      className={
        compact ? 'icon-button job-indicator compact nav-link' : 'nav-link job-indicator'
      }
      aria-label={`后台任务${active > 0 ? `，${active} 个运行中` : ''}`}
      title="后台任务"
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
          <path d="M9 6h11M9 12h11M9 18h11" />
          <path d="m4 6 1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2" />
        </svg>
      ) : (
        '任务'
      )}
      {active > 0 ? <span className="nav-badge">{active}</span> : null}
    </NavLink>
  )
}
