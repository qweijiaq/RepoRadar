import Link from 'next/link'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { clearIntegrationOutcomeAction, setIntegrationOutcomeAction } from '@/app/actions'
import { enqueueIntegrationProjectAction } from '@/app/(app)/jobs/enqueue'
import { CopyIntegrationButton } from '@/app/(app)/workbench/integrations/copy-button'
import type { LibraryStatus } from '@repo-radar/core'

export interface ProjectSuggestionView {
  repo: string
  status: LibraryStatus
  kind: 'missing' | 'optimize'
  action: 'try' | 'watch'
  reason: string
  steps: string[]
  alreadyUsed: boolean
  lastSeenAt: string
  note: string | null
}

export interface IntegrationProjectGroup {
  project: string
  summary: string
  gaps: string[]
  pending: number
  adopted: number
  rejected: number
  lastSeenAt: string
  brief: string
  suggestions: ProjectSuggestionView[]
}

const STATUS_LABEL: Record<LibraryStatus, string> = {
  adopted: '已接入',
  rejected: '不感兴趣',
  pending: '待处理',
}

const STATUS_CLASS: Record<LibraryStatus, string> = {
  adopted: 'chip verified',
  rejected: 'chip subtle',
  pending: 'chip release',
}

const RETURN_TO = '/library?tab=integration&view=project'

export function IntegrationProjectView({ groups }: { groups: IntegrationProjectGroup[] }) {
  return (
    <>
      <div className="library-view-toggle">
        <Link className="chip toggle" href="/library?tab=integration&view=repo">
          按库查看
        </Link>
        <span className="chip toggle active">按维护项目</span>
      </div>

      {groups.length === 0 ? (
        <div className="empty">
          <p>还没有可用的历史接入建议。</p>
          <Link className="btn small" href="/workbench/integrations">
            生成接入建议
          </Link>
        </div>
      ) : (
        <div className="project-library-list">
          {groups.map((group) => (
            <article className="panel project-library-card" key={group.project}>
              <header className="project-library-head">
                <div>
                  <Link className="repo-name" href={`/r/${group.project}`}>
                    {group.project}
                  </Link>
                  <p className="muted small">
                    待处理 {group.pending} · 已接入 {group.adopted} · 不感兴趣 {group.rejected} · 最近{' '}
                    {new Date(group.lastSeenAt).toLocaleDateString('zh-CN')}
                  </p>
                </div>
                <div className="project-library-actions">
                  <Link
                    className="btn quiet small"
                    href={`/workbench/maintain/similar?repo=${encodeURIComponent(group.project)}`}
                  >
                    相似项目对比
                  </Link>
                  <form action={enqueueIntegrationProjectAction}>
                    <input type="hidden" name="project" value={group.project} />
                    <input
                      type="hidden"
                      name="returnTo"
                      value="/library?tab=integration&view=project"
                    />
                    <SubmitButton className="btn quiet small">
                      重新生成这个库
                    </SubmitButton>
                  </form>
                  {group.pending > 0 ? (
                    <CopyIntegrationButton
                      text={group.brief}
                      label={`复制给 AI（${group.pending} 条待处理）`}
                      className="btn small"
                    />
                  ) : (
                    <span className="chip verified">全部已处理</span>
                  )}
                </div>
              </header>
              <p className="muted">{group.summary}</p>
              {group.gaps.length > 0 ? (
                <div className="chips">
                  {group.gaps.map((gap) => (
                    <span className="chip" key={gap}>
                      {gap}
                    </span>
                  ))}
                </div>
              ) : null}
              {group.suggestions.length > 0 ? (
                <details className="collapsible-section" open={group.suggestions.length <= 3}>
                  <summary className="collapsible-summary">
                    <span>历史建议</span>
                    <span className="muted small">{group.suggestions.length} 个库</span>
                  </summary>
                  <ul className="integration-suggestions">
                    {group.suggestions.map((suggestion) => (
                      <li key={suggestion.repo}>
                        <div className="suggestion-head">
                          <Link href={`/r/${suggestion.repo}`}>{suggestion.repo}</Link>
                          <span className={STATUS_CLASS[suggestion.status]}>
                            {STATUS_LABEL[suggestion.status]}
                          </span>
                          <span className="chip subtle">
                            {suggestion.kind === 'missing' ? '缺失功能' : '可优化'}
                          </span>
                        </div>
                        <p className="muted small">{suggestion.reason}</p>
                        {suggestion.note ? (
                          <p className="muted small">执行记录：{suggestion.note}</p>
                        ) : null}
                        <div className="suggestion-feedback">
                          <form action={setIntegrationOutcomeAction}>
                            <input type="hidden" name="project" value={group.project} />
                            <input type="hidden" name="repo" value={suggestion.repo} />
                            <input type="hidden" name="status" value="adopted" />
                            <input type="hidden" name="returnTo" value={RETURN_TO} />
                            <SubmitButton className="btn quiet small">
                              标记已接入
                            </SubmitButton>
                          </form>
                          <form action={setIntegrationOutcomeAction}>
                            <input type="hidden" name="project" value={group.project} />
                            <input type="hidden" name="repo" value={suggestion.repo} />
                            <input type="hidden" name="status" value="rejected" />
                            <input type="hidden" name="returnTo" value={RETURN_TO} />
                            <SubmitButton className="btn quiet small">
                              不感兴趣
                            </SubmitButton>
                          </form>
                          {suggestion.status !== 'pending' ? (
                            <form action={clearIntegrationOutcomeAction}>
                              <input type="hidden" name="project" value={group.project} />
                              <input type="hidden" name="repo" value={suggestion.repo} />
                              <input type="hidden" name="returnTo" value={RETURN_TO} />
                              <SubmitButton className="btn quiet small">
                                恢复待处理
                              </SubmitButton>
                            </form>
                          ) : null}
                          {suggestion.status !== 'pending' ? (
                            <details className="outcome-note">
                              <summary>执行记录{suggestion.note ? ' · 已填写' : ''}</summary>
                              <form action={setIntegrationOutcomeAction}>
                                <input type="hidden" name="project" value={group.project} />
                                <input type="hidden" name="repo" value={suggestion.repo} />
                                <input type="hidden" name="status" value={suggestion.status} />
                                <input type="hidden" name="returnTo" value={RETURN_TO} />
                                <input
                                  className="input"
                                  name="note"
                                  defaultValue={suggestion.note ?? ''}
                                  maxLength={300}
                                  placeholder="PR、commit、安装版本或备注"
                                />
                                <SubmitButton className="btn quiet small">
                                  保存记录
                                </SubmitButton>
                              </form>
                            </details>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}
            </article>
          ))}
        </div>
      )}
    </>
  )
}
