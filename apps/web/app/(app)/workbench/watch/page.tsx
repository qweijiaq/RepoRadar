import Link from 'next/link'
import { SubmitButton } from '@/components/ui/SubmitButton'
import { redirect } from 'next/navigation'
import {
  canWriteTeam,
  listTeamsForUser,
  listWatchIntents,
  listWatchMatches,
  loadHandledState,
  watchMatchHandled,
  getPool,
} from '@repo-radar/core'
import { ConfirmDialog } from '@/components/ui/ConfirmDialog'
import { FormSelect } from '@/components/ui/FormSelect'
import { QueryToast } from '@/components/ui/QueryToast'
import { auth } from '@/auth'
import { sessionUser } from '@/lib/session'
import { markFeedItemDoneAction } from '@/app/(app)/feed/actions'
import { enqueueWatchRunAction } from '@/app/(app)/jobs/enqueue'
import { createWatchIntentAction, deleteWatchIntentAction } from './actions'
import { WatchSubmitButton } from './submit-button'

export const dynamic = 'force-dynamic'

interface WatchPageProps {
  searchParams: Promise<{ error?: string; created?: string; run?: string; count?: string }>
}

export default async function WatchPage({ searchParams }: WatchPageProps) {
  const params = await searchParams
  const session = await auth()
  const currentUser = sessionUser(session)
  if (!currentUser) redirect('/login')

  const pool = getPool()
  const [intents, handled, teams] = await Promise.all([
    listWatchIntents(pool, Number(currentUser.id)),
    loadHandledState(pool, Number(currentUser.id)),
    listTeamsForUser(pool, Number(currentUser.id)),
  ])
  const writableTeams = teams.filter((team) => canWriteTeam(team.role))
  const withMatches = await Promise.all(
    intents.map(async (intent) => ({
      intent,
      matches: (await listWatchMatches(pool, intent.id)).filter(
        (match) => !watchMatchHandled(intent.id, match.repo, handled),
      ),
    })),
  )

  return (
    <div className="page">
      <section className="feed-head">
        <div>
          <p className="eyebrow">订阅代理</p>
          <h1>用一句话盯着你想找的项目</h1>
          <p className="feed-meta">
            不用拆 topic 和语言，直接描述需求。AI 会在候选池里判断哪些项目真正匹配，并解释原因。
          </p>
        </div>
        <div className="feed-actions">
          <Link className="btn small" href="/library?tab=watch">
            命中库
          </Link>
          <Link className="btn quiet small" href="/library?tab=history&kind=watch">
            历史生成
          </Link>
        </div>
      </section>

      <QueryToast
        code={params.error}
        messages={{
          invalid: '描述需要 5-300 个字符。',
          limit: '最多同时保留 10 个关注意图。',
          'not-found': '关注意图不存在或已被删除。',
          team: '团队不存在或你没有写入权限。',
          forbidden: '当前角色只能查看，不能运行或修改这个意图。',
          run: '运行失败，请稍后重试。',
          format: '模型返回格式异常，已自动重试；仍然失败请换一个模型。',
        }}
      />
      {params.created === '1' ? <div className="notice success">关注意图已创建，点「运行匹配」开始找。</div> : null}
      {params.run === 'ok' ? (
        <div className="notice success">这次找到 {params.count ?? 0} 个匹配，已写入下方列表。</div>
      ) : null}
      {params.run === 'empty' ? <div className="notice">这次没有找到足够匹配的项目。可以调整描述或稍后再试。</div> : null}

      <section className="panel">
        <h2>新的关注意图</h2>
        <form action={createWatchIntentAction} className="watch-form">
          <textarea
            name="text"
            rows={3}
            maxLength={300}
            placeholder="例如：MIT 许可证、TypeScript 写的、能做 agent 长期记忆、最近三个月有 release 的项目"
            required
          />
          {writableTeams.length > 0 ? (
            <label className="field">
              <span>归属</span>
              <FormSelect
                name="teamId"
                defaultValue=""
                options={[
                  { value: '', label: '个人意图' },
                  ...writableTeams.map((team) => ({ value: String(team.id), label: team.name })),
                ]}
                ariaLabel="关注意图归属"
              />
            </label>
          ) : null}
          <div className="form-actions">
            <WatchSubmitButton label="创建关注" pendingLabel="创建中…" />
          </div>
        </form>
        <p className="muted small">
          匹配会使用已收录的高质量候选池（按质量分取前 140 个），并在有 GitHub 授权时根据描述提取关键词现场搜索 GitHub，扩大候选范围。
        </p>
      </section>

      {withMatches.length === 0 ? (
        <div className="empty">
          <p>还没有关注意图。</p>
          <p className="small">创建后点「运行匹配」，AI 会从候选池里挑出符合描述的项目。</p>
        </div>
      ) : (
        withMatches.map(({ intent, matches }) => (
          <article className="integration-card watch-card" id={`intent-${intent.id}`} key={intent.id}>
            <header className="integration-head">
              <div>
                <p className="watch-intent">{intent.text}</p>
                <span className="integration-auto">
                  创建于 {new Date(intent.createdAt).toLocaleDateString('zh-CN')}
                  {intent.teamName ? ` · 团队 · ${intent.teamName}` : ''}
                  {intent.access === 'read' ? ' · 只读' : ''}
                </span>
              </div>
              {intent.access !== 'read' ? (
                <div className="integration-head-actions">
                  <form action={enqueueWatchRunAction}>
                    <input type="hidden" name="id" value={intent.id} />
                    <WatchSubmitButton label="运行匹配" pendingLabel="匹配中…" />
                  </form>
                  <ConfirmDialog
                    action={deleteWatchIntentAction}
                    fields={{ id: String(intent.id) }}
                    triggerLabel="删除"
                    triggerClassName="btn quiet danger small"
                    title="删除关注意图"
                    description="删除后这个意图的历史匹配也会一并删除，不影响已收藏的仓库。"
                    confirmLabel="确认删除"
                  />
                </div>
              ) : null}
            </header>

            {matches.length > 0 ? (
              <details className="collapsible-section watch-matches-section" open={matches.length <= 3}>
                <summary className="collapsible-summary">
                  <span>匹配结果</span>
                  <span className="muted small">{matches.length} 个 · 点击展开或收起</span>
                </summary>
              <ul className="watch-matches">
                {matches.map((match) => (
                  <li key={match.repo}>
                    <div className="suggestion-head">
                      <Link href={`/r/${match.repo}`}>{match.repo}</Link>
                      <span className="chip used">匹配 {match.score}</span>
                      <a href={`https://github.com/${match.repo}`} target="_blank" rel="noreferrer" className="muted small">
                        GitHub
                      </a>
                      <form action={markFeedItemDoneAction} className="inline-form">
                        <input type="hidden" name="itemKey" value={`watch:${intent.id}:${match.repo}`} />
                        <input type="hidden" name="kind" value="watch" />
                        <input type="hidden" name="returnTo" value={`/workbench/watch#intent-${intent.id}`} />
                        <SubmitButton className="btn quiet small">
                          已接入
                        </SubmitButton>
                      </form>
                    </div>
                    <p className="muted small">{match.reason}</p>
                    <span className="integration-auto">
                      匹配于 {new Date(match.createdAt).toLocaleString('zh-CN')}
                    </span>
                  </li>
                ))}
              </ul>
              </details>
            ) : (
              <p className="muted small watch-empty">还没有匹配结果。点击「运行匹配」开始。</p>
            )}
          </article>
        ))
      )}
    </div>
  )
}
