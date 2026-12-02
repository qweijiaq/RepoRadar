'use client'

import { useEffect, useRef, useState } from 'react'
import { GITHUB_URL } from './site-content'

type FeedbackStatus =
  | 'new'
  | 'accepted'
  | 'fixing'
  | 'integrating'
  | 'shipped'
  | 'rejected'

interface RoadmapItem {
  id: string
  title: string
  summary: string
  status: Exclude<FeedbackStatus, 'new'>
  date: string
  reason: string
  version: string
  source: string
  sourceFeedbackId: string | null
  votes: number
}

interface FeedbackItem {
  id: string
  kind: string
  title: string
  body: string
  status: FeedbackStatus
  reply: string
  votes: number
  createdAt: string
}

interface FeedbackSnapshot {
  project: {
    slug: string
    name: string
    description: string
  }
  roadmap: RoadmapItem[]
  feedback: FeedbackItem[]
  stats: {
    feedbackCount: number
    publicFeedbackCount: number
    roadmapCount: number
    shippedCount: number
  }
}

const ROADMAP_STATUSES: Array<{
  id: Exclude<FeedbackStatus, 'new'>
  label: string
  tone: string
  description: string
}> = [
  { id: 'accepted', label: '已采纳', tone: 'accepted', description: '维护者确认要做' },
  { id: 'fixing', label: '修复中', tone: 'fixing', description: '正在修复或验证' },
  { id: 'integrating', label: '接入中', tone: 'integrating', description: '正在接入数据或能力' },
  { id: 'shipped', label: '已上线', tone: 'shipped', description: '已经发布' },
  { id: 'rejected', label: '已拒绝', tone: 'rejected', description: '当前不做，原因公开' },
]

const STATUS_META: Record<FeedbackStatus, { label: string; tone: string }> = {
  new: { label: '待处理', tone: 'new' },
  accepted: { label: '已采纳', tone: 'accepted' },
  fixing: { label: '修复中', tone: 'fixing' },
  integrating: { label: '接入中', tone: 'integrating' },
  shipped: { label: '已上线', tone: 'shipped' },
  rejected: { label: '已拒绝', tone: 'rejected' },
}

function displayDate(value: string | undefined): string {
  if (!value) return ''
  const match = value.match(/\d{4}[-.]\d{2}[-.]\d{2}/)
  return match ? match[0].replaceAll('-', '.') : value.slice(0, 10)
}

export function ExternalFeedback({
  apiUrl,
  project,
}: {
  apiUrl: string
  project: string
}) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<FeedbackSnapshot | null>(null)
  const [visible, setVisible] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  const boardUrl = `${apiUrl}/p/${encodeURIComponent(project)}`

  // 留言和排期在首屏下方，滚到附近再请求 Feedback Desk，
  // 避免首屏和英雄图抢网络。
  useEffect(() => {
    const node = rootRef.current
    if (!node) return
    if (!('IntersectionObserver' in window)) {
      setVisible(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true)
          observer.disconnect()
        }
      },
      { rootMargin: '300px' },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!visible) return
    if (!apiUrl.trim()) {
      setError('FEEDBACK_DESK_URL 未配置')
      setLoading(false)
      return
    }
    let cancelled = false
    const controller = new AbortController()

    async function load() {
      try {
        const response = await fetch(
          `${apiUrl}/api/public/projects/${encodeURIComponent(project)}`,
          {
            signal: controller.signal,
            headers: { accept: 'application/json' },
          },
        )
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        const snapshot = (await response.json()) as FeedbackSnapshot
        if (!cancelled) {
          setData(snapshot)
          setError(null)
        }
      } catch (fetchError) {
        if (!cancelled && (fetchError as Error).name !== 'AbortError') {
          setError('留言台暂时不可用，可能是服务没有启动或地址未配置。')
        }
      } finally {
        if (!cancelled) setLoading(false)
      }
    }

    void load()
    return () => {
      cancelled = true
      controller.abort()
    }
  }, [visible, apiUrl, project])

  if (loading) {
    return (
      <div className="ef" aria-busy="true" ref={rootRef}>
        <div className="ef-loading">
          <span className="ef-skeleton" />
          <span className="ef-skeleton" />
          <span className="ef-skeleton" />
        </div>
        <p className="muted small">
          {visible ? '正在从 Feedback Desk 读取建议和公开排期…' : '滚动到这里后加载建议和公开排期…'}
        </p>
      </div>
    )
  }

  if (error || !data) {
    return (
      <div className="ef">
        <div className="ef-empty">
          <p>Feedback Desk 留言台暂时不可用，可能是服务没有启动或地址未配置。</p>
          <p className="muted small">
            你可以先到项目的 GitHub 仓库提交 issue；留言台恢复后，
            这里会自动显示建议、维护者回复和公开路线图。
          </p>
          <a className="btn small" href={GITHUB_URL} target="_blank" rel="noreferrer">
            打开 GitHub 仓库 ↗
          </a>
        </div>
      </div>
    )
  }

  const pending = data.feedback.filter((item) => item.status === 'new')
  const recent = data.feedback.slice(0, 6)
  const empty = data.roadmap.length === 0 && data.feedback.length === 0
  const roadmapByFeedback = new Map(
    data.roadmap
      .filter((item) => item.sourceFeedbackId)
      .map((item) => [item.sourceFeedbackId as string, item]),
  )

  return (
    <div className="ef">
      <div className="ef-toolbar">
        <div className="ef-stats">
          <span>
            <strong>{data.stats.roadmapCount}</strong> 条路线图
          </span>
          <span>
            <strong>{data.stats.publicFeedbackCount}</strong> 条公开留言
          </span>
          <span>
            <strong>{data.stats.shippedCount}</strong> 条已上线
          </span>
        </div>
        <div className="ef-actions">
          <a className="btn small solid" href={boardUrl} target="_blank" rel="noreferrer">
            写一条留言 ↗
          </a>
          <a className="btn small" href={boardUrl} target="_blank" rel="noreferrer">
            打开留言台
          </a>
          <a
            className="btn quiet small"
            href={`${apiUrl}/p/${encodeURIComponent(project)}/rss.xml`}
            target="_blank"
            rel="noreferrer"
          >
            RSS
          </a>
        </div>
      </div>

      {empty ? (
        <div className="ef-empty">
          <p>还没有公开建议或路线图。</p>
          <p className="muted small">
            打开留言台提交第一条建议；维护者在 Feedback Desk 后台处理后，这里会自动显示。
          </p>
        </div>
      ) : null}

      {pending.length > 0 ? (
        <section className="ef-pending">
          <div className="ef-pending-head">
            <h3>待处理建议</h3>
            <span>{pending.length}</span>
          </div>
          <div className="ef-pending-list">
            {pending.slice(0, 6).map((item) => (
              <article className="ef-pending-card" key={item.id}>
                <div className="ef-meta">
                  <span className="ef-kind">{item.kind}</span>
                  <time dateTime={item.createdAt}>{displayDate(item.createdAt)}</time>
                </div>
                <h4>{item.title}</h4>
                <p>{item.body}</p>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      <div className="ef-board">
        {ROADMAP_STATUSES.map((status) => {
          const items = data.roadmap.filter((item) => item.status === status.id)
          return (
            <section className={`ef-col tone-${status.tone}`} key={status.id}>
              <header className="ef-col-head">
                <h3>
                  {status.label}
                  <span>{items.length}</span>
                </h3>
                <p>{status.description}</p>
              </header>
              <div className="ef-col-body">
                {items.length === 0 ? (
                  <p className="ef-col-empty">暂无</p>
                ) : (
                  items.map((item) => (
                    <article className="ef-card" key={item.id}>
                      <div className="ef-meta">
                        <span className={`ef-chip ${status.tone}`}>{status.label}</span>
                        <span>{item.date}</span>
                      </div>
                      <h4>{item.title}</h4>
                      <p>{item.summary}</p>
                      {item.version ? <p className="ef-version">版本 {item.version}</p> : null}
                      {item.reason ? (
                        <div className="ef-reason">
                          <strong>拒绝原因</strong>
                          <p>{item.reason}</p>
                        </div>
                      ) : null}
                      <div className="ef-card-foot">
                        <span>{item.source === 'user' ? '来自用户建议' : '维护者添加'}</span>
                        <span>同感 {item.votes}</span>
                      </div>
                    </article>
                  ))
                )}
              </div>
            </section>
          )
        })}
      </div>

      {recent.length > 0 ? (
        <section className="ef-feedback">
          <div className="ef-feedback-head">
            <h3>最近公开留言</h3>
            <a href={boardUrl} target="_blank" rel="noreferrer">
              查看全部 ↗
            </a>
          </div>
          <div className="ef-feedback-list">
            {recent.map((item) => {
              const meta = STATUS_META[item.status] ?? STATUS_META.new
              const linked = roadmapByFeedback.get(item.id)
              const reason = item.status === 'rejected' ? linked?.reason : ''
              return (
                <article className="ef-feedback-item" key={item.id}>
                  <div className="ef-meta">
                    <span className={`ef-chip ${meta.tone}`}>{meta.label}</span>
                    <span className="ef-kind">{item.kind}</span>
                    <time dateTime={item.createdAt}>{displayDate(item.createdAt)}</time>
                  </div>
                  <h4>{item.title}</h4>
                  <p>{item.body}</p>
                  {reason ? (
                    <div className="ef-reason">
                      <strong>拒绝原因</strong>
                      <p>{reason}</p>
                    </div>
                  ) : null}
                  {item.reply ? (
                    <div className="ef-reply">
                      <strong>官方回复</strong>
                      <p>{item.reply}</p>
                    </div>
                  ) : null}
                  <div className="ef-card-foot">
                    <span>同感 {item.votes}</span>
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      ) : null}
    </div>
  )
}
