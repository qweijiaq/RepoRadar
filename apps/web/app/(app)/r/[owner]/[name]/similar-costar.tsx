'use client'

import Link from 'next/link'
import { useState, useTransition } from 'react'
import { findSimilarByCoStarAction, type CoStarSimilarItem } from './actions'

type Phase = 'idle' | 'queued' | 'running' | 'done' | 'limited' | 'deferred' | 'error'

export function SimilarCoStar({ fullName }: { fullName: string }) {
  const [pending, startTransition] = useTransition()
  const [phase, setPhase] = useState<Phase>('idle')
  const [items, setItems] = useState<CoStarSimilarItem[]>([])
  const [retryAfter, setRetryAfter] = useState(0)

  function run() {
    setPhase('queued')
    setRetryAfter(0)
    startTransition(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
      setPhase('running')
      try {
        const result = await findSimilarByCoStarAction(fullName)
        if (result.status === 'limited') {
          setRetryAfter(result.retryAfter)
          setPhase('limited')
          return
        }
        if (result.status === 'deferred') {
          setPhase('deferred')
          return
        }
        if (result.status === 'error' || result.status === 'disabled') {
          setPhase('error')
          return
        }
        setItems(result.items)
        setPhase('done')
      } catch {
        setPhase('error')
      }
    })
  }

  const busy = pending || phase === 'queued' || phase === 'running'

  const statusText =
    phase === 'queued'
      ? '排队中，等待上一条计算结束…'
      : phase === 'running'
        ? '计算中，正在抓取 stargazers 样本并求交集…'
        : '按共同 star 者精算，每次最多 3000 个样本。'

  return (
    <div>
      <div className="feed-actions">
        <button className="btn quiet small" type="button" onClick={run} disabled={busy}>
          {busy ? (phase === 'queued' ? '排队中…' : '计算中…') : '找相似（共同 star 者）'}
        </button>
        <span className="muted small">{statusText}</span>
      </div>
      {phase === 'limited' ? (
        <p className="muted small">操作太频繁，请 {retryAfter || 60} 秒后再试。</p>
      ) : null}
      {phase === 'deferred' ? (
        <p className="muted small">今日 star 抓取预算已用完，请明天再试。</p>
      ) : null}
      {phase === 'error' ? (
        <p className="muted small">计算失败，请稍后重试。</p>
      ) : null}
      {phase === 'done' && items.length === 0 ? (
        <p className="muted small">暂无可用的共同 star 者，样本积累中。</p>
      ) : null}
      {phase === 'done' && items.length > 0 ? (
        <ul className="similar-list">
          {items.map((item) => (
            <li key={item.repoFullName}>
              <Link href={`/r/${item.repoFullName}`}>{item.repoFullName}</Link>
              <span className="similar-meta">
                共享 {item.sharedCount} 个 star 者（样本 {item.samplePairs}）
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
