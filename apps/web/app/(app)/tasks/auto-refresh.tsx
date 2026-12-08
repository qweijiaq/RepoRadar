'use client'

import { useEffect } from 'react'
import { useRouter } from 'next/navigation'

interface JobSnapshot {
  id: number
  status: string
  progress?: string | null
}

/**
 * 任务页自动刷新：不再每 5 秒整页 router.refresh()，而是轻量拉 /api/jobs，
 * 只有出现终态（完成/失败/取消）时才刷新整页把结果与按钮更新过来。
 * 运行中任务的进度文案由各自的进度条自身轮询展示，不需要整页重建。
 */
export function JobAutoRefresh() {
  const router = useRouter()

  useEffect(() => {
    let cancelled = false
    let timer = 0
    let previous = new Map<number, string>()

    async function tick() {
      if (document.visibilityState !== 'visible') {
        timer = window.setTimeout(() => void tick(), 4000)
        return
      }
      try {
        const response = await fetch('/api/jobs', { cache: 'no-store' })
        if (!response.ok) throw new Error(String(response.status))
        const data = (await response.json()) as { jobs?: JobSnapshot[] }
        if (cancelled) return
        const jobs = data.jobs ?? []
        let terminalChange = false
        const next = new Map<number, string>()
        for (const job of jobs) {
          next.set(job.id, job.status)
          const before = previous.get(job.id)
          if (before && before !== job.status && (job.status === 'succeeded' || job.status === 'failed' || job.status === 'cancelled')) {
            terminalChange = true
          }
        }
        previous = next
        if (terminalChange) router.refresh()
        if (!cancelled && jobs.every((job) => job.status !== 'queued' && job.status !== 'running')) {
          // 没有活跃任务了：停止轮询，由页面自身在用户操作时 update
          return
        }
      } catch {
        // 网络抖动忽略，下一拍再试
      }
      if (!cancelled) timer = window.setTimeout(() => void tick(), 4000)
    }

    void tick()
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [router])

  return null
}
