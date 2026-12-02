import Link from 'next/link'
import { redirect } from 'next/navigation'
import {
  buildIntegrationBrief,
  buildProjectIntegrationBrief,
  findIntegrationReportById,
  findLatestIntegrationReport,
  listFeedDismissals,
  listFeedStatuses,
  listIntegrationImpacts,
  listIntegrationOutcomes,
  listUserProjects,
  removeHandledSuggestions,
  getPool,
} from '@repo-radar/core'
import {
  addUserProjectAction,
  clearIntegrationOutcomeAction,
  removeUserProjectAction,
  setIntegrationOutcomeAction,
  toggleProjectActiveAction,
} from '@/app/actions'
import {
  enqueueComparisonAction,
  enqueueIntegrationAction,
  enqueueIntegrationProjectAction,
  enqueueIntegrationTrialAction,
} from '@/app/(app)/jobs/enqueue'
import { auth } from '@/auth'
import { isDemoLogin } from '@/lib/readonly'
import { sessionUser } from '@/lib/session'
import { CopyIntegrationButton } from './copy-button'
import { QueryToast } from '@/components/ui/QueryToast'

export const dynamic = 'force-dynamic'
export const metadata = { title: '我的项目 — RepoRadar' }

interface IntegrationsPageProps {
  searchParams: Promise<{ error?: string; report?: string }>
}

export default async function IntegrationsPage({ searchParams }: IntegrationsPageProps) {
  const params = await searchParams
  const session = await auth()
  const currentUser = sessionUser(session)
  if (!currentUser) redirect('/login')
  const readOnly = isDemoLogin(currentUser.login)

  const pool = getPool()
  const requestedReport = Number(params.report)
  const [projects, latestReport, outcomes, selectedReport, dismissals, statuses, impacts] =
    await Promise.all([
    listUserProjects(pool, Number(currentUser.id)),
    findLatestIntegrationReport(pool, Number(currentUser.id)),
    listIntegrationOutcomes(pool, Number(currentUser.id)),
    Number.isFinite(requestedReport) && requestedReport > 0
      ? findIntegrationReportById(pool, Number(currentUser.id), requestedReport)
      : Promise.resolve(null),
    listFeedDismissals(pool, Number(currentUser.id)),
      listFeedStatuses(pool, Number(currentUser.id)),
      listIntegrationImpacts(pool, Number(currentUser.id), 5),
    ])
  const latest = selectedReport ?? latestReport
  const outcomeMap = new Map(
    outcomes.map((outcome) => [
      `${outcome.projectFullName}|${outcome.suggestionRepo}`.toLowerCase(),
      outcome,
    ]),
  )
  const dismissedIntegrationKeys = new Set(
    dismissals
      .filter((entry) => entry.key.startsWith('integration:'))
      .map((entry) => entry.key.toLowerCase()),
  )
  const doneIntegrationKeys = new Set(
    statuses
      .filter((entry) => entry.key.startsWith('integration:'))
      .map((entry) => entry.key.toLowerCase()),
  )
  function suggestionStatus(project: string, repo: string): 'adopted' | 'rejected' | null {
    const explicit = outcomeMap.get(`${project}|${repo}`.toLowerCase())
    if (explicit) return explicit.status
    const key = `integration:${project}:${repo}`.toLowerCase()
    if (dismissedIntegrationKeys.has(key)) return 'rejected'
    if (doneIntegrationKeys.has(key)) return 'adopted'
    return null
  }
  const returnTo =
    selectedReport && Number.isFinite(requestedReport) && requestedReport > 0
      ? `/workbench/integrations?report=${requestedReport}`
      : '/workbench/integrations'
  const activeProjects = projects.filter((project) => project.active)
  const briefMeta = latest
    ? {
        generatedAt: new Date(latest.generatedAt).toLocaleString('zh-CN'),
        focus: latest.focus,
        usedProjects: latest.usedProjects,
        auto: latest.auto,
      }
    : null
  function pairFromIntegrationKey(key: string): string | null {
    if (!key.startsWith('integration:')) return null
    const rest = key.slice('integration:'.length)
    const separator = rest.indexOf(':')
    if (separator <= 0) return null
    return `${rest.slice(0, separator)}|${rest.slice(separator + 1)}`
  }
  const handledPairs = new Set(outcomeMap.keys())
  for (const key of [...dismissedIntegrationKeys, ...doneIntegrationKeys]) {
    const pair = pairFromIntegrationKey(key)
    if (pair) handledPairs.add(pair)
  }
  const copyableProjects = latest ? removeHandledSuggestions(latest.report.projects, handledPairs) : []
  const copyableSuggestions = copyableProjects.reduce(
    (count, project) => count + project.suggestions.length,
    0,
  )
  const reportStatusCounts = (latest?.report.projects ?? []).reduce(
    (counts, project) => {
      for (const suggestion of project.suggestions) {
        const status = suggestionStatus(project.repo, suggestion.repo)
        if (status === 'adopted') counts.adopted += 1
        else if (status === 'rejected') counts.rejected += 1
        else counts.pending += 1
      }
      return counts
    },
    { adopted: 0, rejected: 0, pending: 0 },
  )
  const allBrief =
    latest && briefMeta && copyableSuggestions > 0
      ? buildIntegrationBrief(copyableProjects, briefMeta)
      : ''

  return (
    <div className="page">
      <section className="feed-head">
        <div>
          <p className="eyebrow">项目</p>
          <h1>我的项目</h1>
          <p className="feed-meta">
            选一个正在维护的项目，直接做一件事：找候选、做相似对比、看维护周报，或者看依赖。
          </p>
        </div>
        <div className="feed-actions">
          <Link className="btn small" href="/discover">
            发现新项目
          </Link>
          <Link className="btn quiet small" href="/library?tab=integration">
            建议库
          </Link>
          <Link className="btn quiet small" href="/library?tab=history&kind=integration">
            历史报告
          </Link>
        </div>
      </section>

      <QueryToast
        code={params.error}
        messages={{
          'no-projects': '还没有可用的项目。先在下面添加一个，或去设置页同步 GitHub 画像。',
          'need-token': '添加新项目需要 GitHub 登录授权，请重新登录后再试。',
          'not-found': '没有找到这个仓库。',
          invalid: '仓库格式应为 owner/name。',
          generate: '生成失败，请检查模型配置或稍后重试。',
          format:
            '模型调用成功，但返回的内容不是合法 JSON（常见于输出被截断）。系统已自动重试；仍然失败时请换一个模型，或把「本轮关注」写得更具体后重试。',
          'compare-candidates': '对比至少需要 2 个候选，这份报告里的建议不够。',
          'compare-token': '生成对比需要 GitHub 授权，请重新登录后再试。',
          compare: '对比生成失败，请稍后再试。',
          'compare-format': '对比生成失败：模型返回格式异常，已自动重试，请稍后再试。',
        }}
      />

      <section className="panel" id="projects">
        <div className="panel-heading-row">
          <div>
            <h2>正在维护的项目</h2>
            <p className="muted small">
              标记为「维护中」的项目会参与接入建议，每轮最多分析 5 个；没有标记时，AI 会根据最近推送的仓库自动选择。
              私有仓库需要 GitHub <code>repo</code> 授权后才会同步到列表。
            </p>
          </div>
          <span className="muted small">
            {projects.length} 个 · {activeProjects.length} 个维护中
          </span>
        </div>

        {projects.length > 0 ? (
          <ul className="project-list">
            {projects.map((project) => (
              <li className={project.active ? 'project-row active' : 'project-row'} key={project.repoFullName}>
                <div className="project-main">
                  <Link className="repo-name" href={`/r/${project.repoFullName}`}>
                    {project.repoFullName}
                  </Link>
                  <p className="muted small">
                    {project.description ?? '暂无描述'}
                    {project.language ? ` · ${project.language}` : ''}
                  </p>
                  <span className="project-source">
                    {project.source === 'owned' ? '自动同步' : '手动添加'}
                    {project.lastPushedAt
                      ? ` · 最近推送 ${new Date(project.lastPushedAt).toLocaleDateString('zh-CN')}`
                      : ''}
                  </span>
                </div>
                <div className="project-actions">
                  {readOnly ? (
                    <span className={project.active ? 'chip toggle active' : 'chip toggle'}>
                      {project.active ? '维护中' : '未启用'}
                    </span>
                  ) : (
                    <form action={toggleProjectActiveAction}>
                      <input type="hidden" name="repo" value={project.repoFullName} />
                      <input type="hidden" name="active" value={project.active ? '0' : '1'} />
                      <button type="submit" className={project.active ? 'chip toggle active' : 'chip toggle'}>
                        {project.active ? '维护中' : '未启用'}
                      </button>
                    </form>
                  )}
                  {readOnly ? null : (
                    <form action={enqueueIntegrationProjectAction}>
                      <input type="hidden" name="project" value={project.repoFullName} />
                      <input type="hidden" name="returnTo" value="/workbench/integrations" />
                      <button className="btn small" type="submit">
                        找候选
                      </button>
                    </form>
                  )}
                  <Link
                    className="btn quiet small"
                    href={`/workbench/maintain/similar?repo=${encodeURIComponent(project.repoFullName)}`}
                  >
                    相似对比
                  </Link>
                  <Link className="btn quiet small" href="/workbench/maintain">
                    维护周报
                  </Link>
                  <Link className="btn quiet small" href="/workbench/dependencies">
                    依赖
                  </Link>
                  {!readOnly && project.source === 'manual' ? (
                    <form action={removeUserProjectAction}>
                      <input type="hidden" name="repo" value={project.repoFullName} />
                      <button className="btn quiet small" type="submit">
                        移除
                      </button>
                    </form>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted small">还没有项目。可以在下面手动添加，或先同步 GitHub 画像。</p>
        )}

        {readOnly ? (
          <p className="muted small">演示账号只读：可以查看项目和已有报告，生成任务需要自行部署并使用真实 GitHub 登录。</p>
        ) : (
          <>
            <div className="project-batch">
              <form action={enqueueIntegrationAction}>
                <button className="btn small" type="submit">
                  批量分析维护中的项目
                </button>
              </form>
              <p className="muted small">每轮最多 5 个项目。想只分析一个项目，用上面的「找候选」。</p>
            </div>

            <form action={addUserProjectAction} className="project-add">
              <input className="input" name="repo" placeholder="owner/repo" />
              <button className="btn small" type="submit">
                添加项目
              </button>
            </form>
          </>
        )}
      </section>

      {impacts.length > 0 ? (
        <section className="panel" id="impact-radar">
          <h2>接入回访</h2>
          <p className="muted small">标记「已接入」的库发布新版本时，这里会记录一条回访。</p>
          <ul className="maintain-list">
            {impacts.map((impact) => (
              <li key={impact.id}>
                <Link href={`/r/${impact.suggestionRepo}`}>{impact.suggestionRepo}</Link>{' '}
                <span className={impact.kind === 'advisory' ? 'chip rising' : 'chip subtle'}>
                  {impact.kind === 'advisory' ? '安全公告' : impact.version}
                </span>{' '}
                {impact.kind === 'advisory' ? <span className="muted small">{impact.version}</span> : null}
                <span className="muted small">· {impact.projectFullName}</span>
                {impact.url ? (
                  <a href={impact.url} target="_blank" rel="noreferrer">
                    {' '}
                    release
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {latest ? (
        <>
          <div className="integration-report-bar">
            <p className="integration-auto">
              最近生成：{new Date(latest.generatedAt).toLocaleString('zh-CN')}
              {latest.auto ? ` · 未指定项目，AI 自动选择了 ${latest.usedProjects.join('、')}` : ''}
              {latest.focus ? ` · 本轮关注：${latest.focus}` : ''}
              {latest.model ? ` · ${latest.model}` : ''}
              {selectedReport ? ' · 历史版本' : ''}
            </p>
            <div className="library-statuses">
              <span className="chip release">待处理 {reportStatusCounts.pending}</span>
              {reportStatusCounts.adopted > 0 ? (
                <span className="chip verified">已接入 {reportStatusCounts.adopted}</span>
              ) : null}
              {reportStatusCounts.rejected > 0 ? (
                <span className="chip subtle">不感兴趣 {reportStatusCounts.rejected}</span>
              ) : null}
            </div>
            <div className="feed-actions">
              <Link className="btn quiet small" href="/library?tab=integration">
                历史建议库
              </Link>
              {copyableSuggestions > 0 ? (
                <CopyIntegrationButton
                  text={allBrief}
                  label={`复制全部给 AI（${copyableSuggestions} 条待处理）`}
                  className="btn small"
                />
              ) : (
                <span className="chip verified">所有建议都已处理</span>
              )}
            </div>
          </div>
          <p className="muted small integration-copy-hint">
            复制后粘贴给 Claude Code、Cursor 等代码 AI，它会按任务书核实候选并在目标项目里执行接入。已接入和不感兴趣的候选不会出现在任务书里。
          </p>
          {latest.candidateRepos?.length ? (
            <details className="trace-details">
              <summary>
                本次候选池 {latest.candidateCount ?? latest.candidateRepos.length} 个
              </summary>
              <div className="chips">
                {latest.candidateRepos.map((repo) => (
                  <span className="chip subtle" key={repo}>
                    {repo}
                  </span>
                ))}
              </div>
            </details>
          ) : null}
          {latest.report.projects.map((project) => {
            const projectReturnTo = `${returnTo}#project-${project.repo.replace(/[^a-zA-Z0-9_-]/g, '-')}`
            const copyProject = copyableProjects.find((item) => item.repo === project.repo)
            const projectBrief = copyProject
              ? buildProjectIntegrationBrief(copyProject, {
                  generatedAt: briefMeta?.generatedAt,
                  focus: briefMeta?.focus,
                })
              : ''
            return (
              <article
                className="integration-card"
                id={`project-${project.repo.replace(/[^a-zA-Z0-9_-]/g, '-')}`}
                key={project.repo}
              >
                <header className="integration-head">
                  <Link className="repo-name" href={`/r/${project.repo}`}>
                    {project.repo}
                  </Link>
                  <div className="integration-head-actions">
                    <span className="chip subtle">项目</span>
                    {project.suggestions.length >= 2 ? (
                      <form action={enqueueComparisonAction}>
                        <input type="hidden" name="project" value={project.repo} />
                        <input type="hidden" name="returnTo" value={projectReturnTo} />
                        <button className="btn quiet small" type="submit">
                          对比候选
                        </button>
                      </form>
                    ) : null}
                    <form action={enqueueIntegrationProjectAction}>
                      <input type="hidden" name="project" value={project.repo} />
                      <input type="hidden" name="returnTo" value={returnTo} />
                      <button className="btn quiet small" type="submit">
                        重新生成这个库
                      </button>
                    </form>
                    {copyProject ? (
                      <CopyIntegrationButton
                        text={projectBrief}
                        label={`复制给 AI（${copyProject.suggestions.length} 条）`}
                      />
                    ) : (
                      <span className="chip verified">全部已处理</span>
                    )}
                  </div>
                </header>
              <p className="muted">{project.summary}</p>
              {project.gaps.length > 0 ? (
                <div className="chips">
                  {project.gaps.map((gap) => (
                    <span className="chip" key={gap}>
                      {gap}
                    </span>
                  ))}
                </div>
              ) : null}
              {project.suggestions.length > 0 ? (
                <ul className="integration-suggestions">
                  {project.suggestions.map((suggestion) => (
                    <li key={suggestion.repo}>
                      <div className="suggestion-head">
                        <Link href={`/r/${suggestion.repo}`}>{suggestion.repo}</Link>
                        <span className={suggestion.kind === 'missing' ? 'chip release' : 'chip rising'}>
                          {suggestion.kind === 'missing' ? '缺失功能' : '可优化'}
                        </span>
                        <span className="chip subtle">{suggestion.action === 'try' ? '值得接入' : '观望'}</span>
                        {suggestion.alreadyUsed ? <span className="chip used">已在使用</span> : null}
                      </div>
                      <p className="muted small">{suggestion.reason}</p>
                      {suggestion.steps.length > 0 ? (
                        <ol className="suggestion-steps">
                          {suggestion.steps.map((step) => (
                            <li key={step}>{step}</li>
                          ))}
                        </ol>
                      ) : null}
                      {(() => {
                        const status = suggestionStatus(project.repo, suggestion.repo)
                        const explicitOutcome = outcomeMap.get(
                          `${project.repo}|${suggestion.repo}`.toLowerCase(),
                        )
                        return (
                          <div className="suggestion-feedback">
                            {status === 'adopted' ? <span className="chip verified">已接入</span> : null}
                            {status === 'rejected' ? <span className="chip subtle">已忽略</span> : null}
                            {status === null ? <span className="chip">待处理</span> : null}
                            {explicitOutcome ? (
                              <span className="muted small">
                                {new Date(explicitOutcome.updatedAt).toLocaleDateString('zh-CN')}
                              </span>
                            ) : null}
                            {explicitOutcome?.note ? (
                              <p className="outcome-note-text">{explicitOutcome.note}</p>
                            ) : null}
                            <form action={setIntegrationOutcomeAction}>
                              <input type="hidden" name="project" value={project.repo} />
                              <input type="hidden" name="repo" value={suggestion.repo} />
                              <input type="hidden" name="status" value="adopted" />
                              <input type="hidden" name="returnTo" value={projectReturnTo} />
                              <button className="btn quiet small" type="submit">
                                标记已接入
                              </button>
                            </form>
                            <form action={setIntegrationOutcomeAction}>
                              <input type="hidden" name="project" value={project.repo} />
                              <input type="hidden" name="repo" value={suggestion.repo} />
                              <input type="hidden" name="status" value="rejected" />
                              <input type="hidden" name="returnTo" value={projectReturnTo} />
                              <button className="btn quiet small" type="submit">
                                不感兴趣
                              </button>
                            </form>
                            <form action={enqueueIntegrationTrialAction}>
                              <input type="hidden" name="project" value={project.repo} />
                              <input type="hidden" name="repo" value={suggestion.repo} />
                              <input
                                type="hidden"
                                name="steps"
                                value={JSON.stringify(suggestion.steps)}
                              />
                              <input
                                className="trial-file-input"
                                type="text"
                                name="file"
                                placeholder="接入文件（可选），如 src/lib/foo.ts"
                                aria-label="接入文件路径"
                              />
                              <button
                                className="btn small"
                                type="submit"
                                title="在 Docker 沙箱里真的装一次依赖并构建，不改动远端仓库"
                              >
                                试接入（沙箱预演）
                              </button>
                            </form>
                            {explicitOutcome ? (
                              <details className="outcome-note">
                                <summary>
                                  执行记录{explicitOutcome.note ? ' · 已填写' : ''}
                                </summary>
                                <form action={setIntegrationOutcomeAction}>
                                  <input type="hidden" name="project" value={project.repo} />
                                  <input type="hidden" name="repo" value={suggestion.repo} />
                                  <input type="hidden" name="status" value={explicitOutcome.status} />
                                  <input type="hidden" name="returnTo" value={projectReturnTo} />
                                  <input
                                    className="input"
                                    name="note"
                                    defaultValue={explicitOutcome.note ?? ''}
                                    maxLength={300}
                                    placeholder="PR、commit、安装版本或备注"
                                  />
                                  <button className="btn quiet small" type="submit">
                                    保存记录
                                  </button>
                                </form>
                              </details>
                            ) : null}
                            {explicitOutcome ? (
                              <form action={clearIntegrationOutcomeAction}>
                                <input type="hidden" name="project" value={project.repo} />
                                <input type="hidden" name="repo" value={suggestion.repo} />
                                <input type="hidden" name="returnTo" value={projectReturnTo} />
                                <button className="btn quiet small" type="submit">
                                  重置状态
                                </button>
                              </form>
                            ) : null}
                          </div>
                        )
                      })()}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted small">没有找到合适的候选。</p>
              )}
              </article>
            )
          })}
        </>
      ) : (
        <div className="empty">
          <p>还没有生成过接入建议。</p>
          <p className="small">
            {activeProjects.length > 0
              ? `已选中 ${activeProjects.length} 个维护中的项目，点击右上角生成。`
              : '标记至少一个维护中的项目，或直接点击生成让 AI 根据最近活动自动选择。'}
          </p>
        </div>
      )}
    </div>
  )
}
