import Link from 'next/link'
import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { after } from 'next/server'
import {
  buildFeedbackContext,
  buildCoStarBoost,
  buildFeedOpportunities,
  COSTAR_MIN_SHARED,
  depsIndexEnabled,
  discoverHiddenGems,
  diversifyRanking,
  findEnrichedRepos,
  findLatestIntegrationReport,
  findLatestMaintainerReport,
  groupByProfileTopic,
  hiddenGemsFromLibrary,
  isLikelyEnglishDescription,
  listFeedDismissals,
  listFeedImpressions,
  listFeedStatuses,
  listFeedbackSignals,
  listIntegrationOutcomes,
  listUserProjects,
  listWatchIntents,
  listWatchMatches,
  loadConfig,
  loadDependencyCandidates,
  loadFeedSnapshot,
  loadFeedSnapshotPage,
  loadFeedback,
  loadRecentReleaseRepoNames,
  loadReleaseEvents,
  loadRepoTranslations,
  loadStoredLlmConfig,
  loadSubscriptions,
  loadUserStars,
  type DependencyCandidate,
  OPPORTUNITY_LABEL,
  RADAR_MODES,
  isGithubTokenInvalid,
  isRadarMode,
  recordFeedImpressions,
  radarPersona,
  rankForUser,
  refreshFeedSnapshot,
  risingRepos,
  warmRepoTranslations,
  type FeedOpportunity,
  type HiddenGem,
  type OpportunityKind,
  type RadarMode,
  getPool,
  findLatestIssueDraft,
} from '@repo-radar/core'
import { auth } from '@/auth'
import { signInGithubAction } from '@/app/actions'
import { enqueueDiscoveryAction } from '@/app/(app)/jobs/enqueue'
import { RepoCard } from '@/components/RepoCard'
import { QueryToast } from '@/components/ui/QueryToast'
import { isAdminUser } from '@/lib/admin'
import { CollectionsView } from '@/app/(app)/collections/collections-view'
import { loadCoStarEvidence, type CoStarEvidence } from '@/lib/discovery-extras'
import { resolveGithubToken, sessionUser } from '@/lib/session'
import { findUserById } from '@/lib/users'
import { dismissOnboardingAction, markFeedItemDoneAction, setRadarModeAction } from './actions'
import { FeedDismissButton } from './dismiss-button'
import { RefreshFeedButton } from './refresh-button'
import { createRadarShareAction } from './share-action'

export const dynamic = 'force-dynamic'

// 同一用户短时间内只触发一次快照重建。
const snapshotRefreshing = new Set<number>()

interface FeedFilters {
  verified: boolean
  release: boolean
  rising: boolean
  language: string
}

interface FeedPageProps {
  searchParams: Promise<{
    tab?: string
    mode?: string
    refresh?: string
    seed?: string
    verified?: string
    release?: string
    rising?: string
    language?: string
    q?: string
    limit?: string
    err?: string
    marked?: string
  }>
}

function buildFilterHref(
  filters: FeedFilters,
  overrides: Partial<Record<keyof FeedFilters, string | null>>,
  extras: { query?: string; limit?: number } = {},
): string {
  const next: FeedFilters = { ...filters }
  for (const [key, value] of Object.entries(overrides) as Array<[keyof FeedFilters, string | null]>) {
    if (key === 'language') next.language = value ?? ''
    else next[key] = value === '1' || value === null ? value === '1' : false
  }

  const params = new URLSearchParams({ tab: 'library' })
  if (next.verified) params.set('verified', '1')
  if (next.release) params.set('release', '1')
  if (next.rising) params.set('rising', '1')
  if (next.language) params.set('language', next.language)
  if (extras.query) params.set('q', extras.query)
  if (extras.limit && extras.limit > 30) params.set('limit', String(extras.limit))
  return `/feed?${params.toString()}`
}

function unique(values: Array<string | null | undefined>): string[] {
  return [...new Set(values.filter((value): value is string => Boolean(value)))]
}

function rotateGems(gems: HiddenGem[], seed: number, count = 3): HiddenGem[] {
  if (gems.length <= count) return gems.slice(0, count)
  const offset = (seed * count) % gems.length
  return Array.from({ length: count }, (_, index) => gems[(offset + index) % gems.length]!).filter(Boolean)
}

function FeedTabs({ active }: { active: 'radar' | 'library' | 'collections' }) {
  return (
    <div className="feed-tabs">
      <Link className={active === 'radar' ? 'feed-tab active' : 'feed-tab'} href="/feed">
        精选
      </Link>
      <Link className={active === 'library' ? 'feed-tab active' : 'feed-tab'} href="/feed?tab=library">
        工具库
      </Link>
      <Link
        className={active === 'collections' ? 'feed-tab active' : 'feed-tab'}
        href="/feed?tab=collections"
      >
        收藏
      </Link>
    </div>
  )
}

const MODE_HEADLINE: Record<RadarMode, string> = {
  balanced: '今天值得看的几件事',
  focus: '先把项目往前推',
  swap: '换掉不顺手的工具',
  explore: '跳出当前栈看看',
  new: '最近冒出来的项目',
}

const MODE_OPPORTUNITY_KINDS: Record<RadarMode, OpportunityKind[] | undefined> = {
  balanced: undefined,
  focus: ['maintainer', 'dependency', 'integration'],
  swap: ['dependency', 'integration'],
  explore: ['watch', 'integration'],
  new: [],
}

export default async function FeedPage({ searchParams }: FeedPageProps) {
  const params = await searchParams
  const requestHeaders = await headers()
  const hardRefresh = /no-cache|max-age=0/i.test(requestHeaders.get('cache-control') ?? '')
  const tab =
    params.tab === 'library' ? 'library' : params.tab === 'collections' ? 'collections' : 'radar'
  const seed = Math.max(0, Number.parseInt(params.seed ?? '0', 10) || 0)
  const session = await auth()
  const sessionInfo = sessionUser(session)
  if (!sessionInfo) redirect('/login')
  const userId = Number(sessionInfo.id)
  if (tab === 'collections') {
    return (
      <div className="page">
        <section className="feed-head">
          <div>
            <p className="eyebrow">收藏集</p>
            <h1>你的收藏</h1>
            <p className="feed-meta">把值得回看的项目收进集合，公开的集合可以分享给朋友。</p>
          </div>
        </section>
        <FeedTabs active="collections" />
        <CollectionsView userId={userId} />
      </div>
    )
  }

  const filters: FeedFilters = {
    verified: params.verified === '1',
    release: params.release === '1',
    rising: params.rising === '1',
    language: params.language ?? '',
  }
  const query = (params.q ?? '').trim().slice(0, 80)
  const hasFilters =
    filters.verified || filters.release || filters.rising || Boolean(filters.language) || Boolean(query)
  const requestedLimit = Number.parseInt(params.limit ?? '', 10)
  const libraryLimit =
    Number.isFinite(requestedLimit) && requestedLimit > 30
      ? Math.min(300, Math.ceil(requestedLimit / 30) * 30)
      : 30
  const filterHref = (
    overrides: Partial<Record<keyof FeedFilters, string | null>>,
    extraLimit?: number,
  ) => buildFilterHref(filters, overrides, { query, limit: extraLimit ?? libraryLimit })
  const isLibrary = tab === 'library'
  const returnTo = isLibrary ? '/feed?tab=library' : `/feed?seed=${seed}`
  const opportunityReturnTo = `${returnTo}#radar-opportunities`
  const gemReturnTo = `${returnTo}#radar-gems`
  const pool = getPool()
  const githubToken = (await resolveGithubToken(session))?.token ?? null
  // 先取用户画像，才能把向量相似度下推到 pgvector，避免把 500×1536 个浮点数传到应用层。
  const user = await findUserById(userId)
  const profile = user?.profile ?? null
  const [repos, feedback, signals, starred, subscriptions, latestDraft, projects, intents] =
    await Promise.all([
      findEnrichedRepos(pool, 500, {
        profileEmbedding: profile?.embedding ?? null,
        includeEmbedding: false,
        language: filters.language || null,
        verifiedOnly: filters.verified,
      }),
      loadFeedback(pool, userId),
      listFeedbackSignals(pool, userId),
      loadUserStars(pool, userId),
      loadSubscriptions(pool, userId),
      findLatestIssueDraft(pool, userId),
      listUserProjects(pool, userId),
      listWatchIntents(pool, userId),
    ])
  const admin = await isAdminUser(sessionInfo)
  const recentReleaseNames = await loadRecentReleaseRepoNames(pool, 7)

  const context = buildFeedbackContext(feedback, signals)
  // 语言和「已验证」已经在 SQL 层过滤，这里只处理需要额外数据的条件。
  const filteredRepos = repos.filter((repo) => {
    if (filters.release && !recentReleaseNames.has(repo.fullName)) return false
    if (filters.rising && !(repo.stars7d !== null && repo.stars > repo.stars7d)) return false
    if (query) {
      const haystack = [
        repo.fullName,
        repo.description ?? '',
        repo.language ?? '',
        ...repo.topics,
      ]
        .join(' ')
        .toLowerCase()
      if (!haystack.includes(query.toLowerCase())) return false
    }
    return true
  })
  const pageLimit = isLibrary ? libraryLimit : 30
  const plainFeed =
    !filters.release && !filters.rising && !filters.language && !filters.verified && !query
  // 快照命中时顺序和证据都以快照为准，避免与 worker 的周期重建互相覆盖。
  const snapshot = plainFeed ? await loadFeedSnapshot(pool, userId) : null
  const snapshotPage =
    snapshot && snapshot.ids.length > 0
      ? await loadFeedSnapshotPage(
          pool,
          userId,
          Math.min(300, Math.max(pageLimit, pageLimit * 3)),
          { profileEmbedding: profile?.embedding ?? null, snapshot },
        )
      : null
  let diversified: ReturnType<typeof rankForUser> = []
  let coStarEvidence = new Map<string, CoStarEvidence>()
  if (snapshotPage && snapshot) {
    // 快照已按分数和多样性排好序；这里只补算当前页的分数明细，保持快照顺序。
    coStarEvidence = isLibrary ? new Map() : snapshot.coStarEvidence
    const scored = rankForUser(
      profile,
      snapshotPage,
      Date.now(),
      context,
      subscriptions,
      buildCoStarBoost(coStarEvidence),
    )
    const byName = new Map(scored.map((repo) => [repo.fullName, repo]))
    diversified = snapshotPage
      .map((repo) => byName.get(repo.fullName))
      .filter((repo): repo is (typeof scored)[number] => Boolean(repo))
      .slice(0, pageLimit)
  }
  // 快照缺失、过期，或者页面上的项全被反馈过滤掉时，回退到实时排名。
  if (diversified.length === 0) {
    // 工具库视图不加载 co-star 证据（每次渲染一条额外查询，收益低）。
    coStarEvidence = isLibrary
      ? new Map()
      : await loadCoStarEvidence(
          userId,
          filteredRepos.map((repo) => repo.fullName),
        ).catch(() => new Map<string, CoStarEvidence>())
    diversified = diversifyRanking(
      rankForUser(
        profile,
        filteredRepos,
        Date.now(),
        context,
        subscriptions,
        buildCoStarBoost(coStarEvidence),
      ),
      { limit: pageLimit },
    )
    // 先按实时排名渲染，响应结束后补一个快照给下次请求用；
    // 加成由 refreshFeedSnapshot 内部按 env 计算，与 worker 口径一致。
    if (plainFeed && profile && profile.starredCount > 0 && !snapshotRefreshing.has(userId)) {
      snapshotRefreshing.add(userId)
      after(async () => {
        try {
          await refreshFeedSnapshot(pool, userId)
        } finally {
          snapshotRefreshing.delete(userId)
        }
      })
    }
  }
  const groups = groupByProfileTopic(diversified, profile, {
    maxGroups: isLibrary ? 12 : 4,
    perGroup: isLibrary ? 30 : 8,
    boostFor: (repo) => repo.coStarBoost,
  })
  const savedCount = [...feedback.values()].filter((kind) => kind === 'save').length
  const hiddenCount = feedback.size - savedCount
  const topTopics = Object.entries(profile?.topicWeights ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
  const languageOptions = Object.entries(profile?.languageWeights ?? {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([language]) => language)
  const radarMode: RadarMode =
    (isRadarMode(params.mode) ? params.mode : user?.prefs.radarMode) ?? 'balanced'
  const modeInfo = RADAR_MODES.find((mode) => mode.value === radarMode) ?? RADAR_MODES[0]!
  let persona = radarPersona([])

  const watched = subscriptions.filter((sub) => sub.kind === 'release').map((sub) => sub.value)
  const releases = isLibrary ? await loadReleaseEvents(pool, watched, 5) : []
  const watchedSet = new Set([...starred, ...watched])
  const releaseCount = [...recentReleaseNames].filter((name) => watchedSet.has(name)).length
  const topRising = risingRepos(repos, 1)[0]
  const briefItems =
    latestDraft && latestDraft.summary.length > 0
      ? latestDraft.summary.slice(0, 3)
      : [
          releaseCount > 0
            ? `你关注的项目本周有 ${releaseCount} 个新版本。`
            : '本周关注的项目暂时没有新版本。',
          topRising
            ? `上升最快的是 ${topRising.fullName}（7 天 +${(topRising.growth * 100).toFixed(1)}%）。`
            : 'star 增速还在积累，日常采集几天后会更有信号。',
          profile
            ? `画像来自 ${profile.sourceCounts?.stars ?? profile.starredCount} 个 star、${profile.sourceCounts?.owned ?? 0} 个活跃仓库和 ${profile.sourceCounts?.events ?? 0} 个近期事件。`
            : '还没有建立口味画像，先去设置页同步 GitHub。',
        ]

  let opportunities: FeedOpportunity[] = []
  let gems: HiddenGem[] = []
  let gemPoolSize = 0
  let strictFeedback = false
  let dependencyCandidates: DependencyCandidate[] = []

  if (!isLibrary) {
    const [maintainer, integration, dismissals, statuses, outcomes, impressions] = await Promise.all([
      findLatestMaintainerReport(pool, userId),
      findLatestIntegrationReport(pool, userId),
      listFeedDismissals(pool, userId),
      listFeedStatuses(pool, userId),
      listIntegrationOutcomes(pool, userId),
      listFeedImpressions(pool, userId),
    ])
    const dismissedKeys = new Set([
      ...dismissals.map((item) => item.key),
      ...statuses.map((item) => item.key),
      ...outcomes.map(
        (outcome) => `integration:${outcome.projectFullName}:${outcome.suggestionRepo}`,
      ),
    ])
    const dismissedNames = new Set(
      [
        ...impressions,
        ...dismissals
          .filter((item) => item.kind === 'gem' && item.key.startsWith('gem:'))
          .map((item) => item.key.slice(4)),
        ...statuses
          .filter((item) => item.kind === 'gem' && item.key.startsWith('gem:'))
          .map((item) => item.key.slice(4)),
      ].map((name) => name.toLowerCase()),
    )
    const reasonCounts = dismissals.reduce<Record<string, number>>((counts, item) => {
      counts[item.reason] = (counts[item.reason] ?? 0) + 1
      return counts
    }, {})

    const watch = await Promise.all(
      intents
        .filter((intent) => intent.active)
        .map(async (intent) => ({ intent, matches: await listWatchMatches(pool, intent.id) })),
    )
    opportunities = buildFeedOpportunities({
      maintainer,
      integration,
      watch,
      dismissed: dismissedKeys,
      kinds: MODE_OPPORTUNITY_KINDS[radarMode],
      limit: radarMode === 'explore' ? 3 : 5,
    })

    const activeProjects = projects.filter((project) => project.active)
    persona = radarPersona(activeProjects)
    if (projects.length > 0) {
      dependencyCandidates = await loadDependencyCandidates(userId, pool).catch(() => [])
    }
    const projectLanguages = unique(activeProjects.map((project) => project.language))
    const projectTopics = unique(activeProjects.flatMap((project) => project.topics))
    const profileLanguages = languageOptions
    const profileTopics = topTopics.map(([topic]) => topic)
    const exploreMode = radarMode === 'explore' || radarMode === 'new'
    const languages = (
      exploreMode && profileLanguages.length > 0
        ? profileLanguages
        : projectLanguages.length > 0
          ? projectLanguages
          : profileLanguages
    ).slice(0, 3)
    const topics = (
      exploreMode && profileTopics.length > 0
        ? profileTopics
        : projectTopics.length > 0
          ? projectTopics
          : profileTopics
    ).slice(0, 3)
    const gemCount = radarMode === 'focus' ? 2 : 4
    const known = new Set(
      [...starred, ...projects.map((project) => project.repoFullName), ...feedback.keys()].map((name) =>
        name.toLowerCase(),
      ),
    )

    strictFeedback = Object.keys(reasonCounts).length > 0
    const gemContext = {
      languages,
      topics,
      exclude: new Set([...known, ...dismissedNames]),
      requireLanguage:
        radarMode !== 'explore' &&
        radarMode !== 'new' &&
        (reasonCounts['not-my-stack'] ?? 0) > 0 &&
        languages.length > 0,
      requireTopic:
        radarMode !== 'explore' &&
        radarMode !== 'new' &&
        (reasonCounts['too-broad'] ?? 0) > 0 &&
        topics.length > 0,
      maxAgeDays: radarMode === 'new' ? 365 : undefined,
      sort: radarMode === 'new' ? ('fresh' as const) : ('score' as const),
      fresh: Boolean(params.refresh) || hardRefresh,
      limit: 36,
    }

    const searchGems = await discoverHiddenGems(githubToken, gemContext)
    const libraryGems = hiddenGemsFromLibrary(repos, gemContext)
    const merged = new Map<string, HiddenGem>()
    for (const gem of [...searchGems, ...libraryGems]) {
      if (!merged.has(gem.repo.fullName.toLowerCase())) merged.set(gem.repo.fullName.toLowerCase(), gem)
    }
    const allGems = [...merged.values()]
      .filter((gem) => !dismissedKeys.has(`gem:${gem.repo.fullName}`))
      .sort((left, right) => {
        if (radarMode === 'new') {
          return (Date.parse(right.repo.createdAt ?? '') || 0) - (Date.parse(left.repo.createdAt ?? '') || 0)
        }
        return right.score - left.score
      })
    gemPoolSize = allGems.length
    gems = rotateGems(allGems, seed, gemCount)
    if (gems.length > 0 && gemPoolSize > gems.length) {
      await recordFeedImpressions(pool, userId, gems.map((gem) => gem.repo.fullName))
    }
    const descriptions = gems
      .map((gem) => gem.repo.description ?? '')
      .filter((description) => description.trim().length > 0)
    if (descriptions.some(isLikelyEnglishDescription)) {
      // 只读缓存，模型调用放到响应结束之后，避免首屏被外部接口拖住。
      const translations = await loadRepoTranslations(pool, descriptions)
      if (translations.size > 0) {
        gems = gems.map((gem) => {
          const translated = translations.get(gem.repo.description ?? '')
          return translated ? { ...gem, descriptionZh: translated } : gem
        })
      }
      const missing = descriptions.filter(
        (description) => isLikelyEnglishDescription(description) && !translations.has(description),
      )
      if (missing.length > 0) {
        after(async () => {
          const llm = loadConfig().llm ?? (await loadStoredLlmConfig(pool))
          await warmRepoTranslations(pool, llm, missing)
        })
      }
    }
  }

  const shareSnapshot = JSON.stringify({
    mode: radarMode,
    persona,
    opportunities: opportunities.map((item) => ({
      kind: item.kind,
      title: item.title,
      detail: item.detail,
      evidence: item.evidence,
      repo: item.repo,
    })),
    gems: gems.map((gem) => ({
      repo: gem.repo.fullName,
      description: gem.descriptionZh ?? gem.repo.description ?? '',
      stars: gem.repo.stars,
      language: gem.repo.language,
      reasons: gem.reasons,
      htmlUrl: gem.repo.htmlUrl,
    })),
  })

  const nextSeed = seed + 1
  const onboardingSteps = [
    {
      key: 'profile',
      label: '同步 GitHub 口味画像',
      hint: '从最近 star、活跃仓库和公开事件了解你在做什么',
      done: Boolean(profile),
      href: githubToken ? '/settings#sync' : '/settings#github-status',
      cta: '去同步',
    },
    {
      key: 'project',
      label: '添加正在维护的项目',
      hint: '推荐会优先贴合这些项目的技术栈和缺口',
      done: projects.length > 0,
      href: '/workbench/integrations#projects',
      cta: '添加项目',
    },
    {
      key: 'watch',
      label: '设置一个关注目标',
      hint: '让雷达持续追踪你关心的方向或仓库',
      done: intents.length > 0,
      href: '/workbench/watch',
      cta: '设置目标',
    },
    {
      key: 'digest',
      label: '生成第一份 AI 周报',
      hint: '把本周变化整理成可以行动的情报',
      done: Boolean(latestDraft),
      href: '/workbench/issue',
      cta: '生成周报',
    },
  ]
  const onboardingDone = onboardingSteps.filter((step) => step.done).length
  const showOnboarding =
    !user?.prefs.onboardingDismissed && onboardingDone < onboardingSteps.length - 1
  const emptyPool = repos.length === 0
  const githubAuthInvalid = isGithubTokenInvalid(githubToken)

  return (
    <div className="page">
      <section className="feed-head">
        <div>
          <p className="eyebrow">你的雷达</p>
          <h1>{isLibrary ? '工具库' : MODE_HEADLINE[radarMode]}</h1>
          <p className="feed-meta">
            {isLibrary
              ? '按画像和标签浏览全部已收录项目；这里适合你已经知道自己要找什么的时候。'
              : `${modeInfo.description}。${profile ? `基于 ${profile.sourceCounts?.stars ?? profile.starredCount} 个 star${activeLabel(profile.sourceCounts?.owned)}` : ''}`}
          </p>
          {!isLibrary ? (
            <>
              <p className="radar-persona">
                雷达人格：<strong>{persona.name}</strong> · {persona.detail}
              </p>
              <div className="radar-mode-bar">
                {RADAR_MODES.map((mode) => (
                  <form action={setRadarModeAction} key={mode.value}>
                    <input type="hidden" name="mode" value={mode.value} />
                    <button
                      type="submit"
                      className={mode.value === radarMode ? 'mode-chip active' : 'mode-chip'}
                    >
                      {mode.label}
                    </button>
                  </form>
                ))}
              </div>
            </>
          ) : null}
          <FeedTabs active={isLibrary ? 'library' : 'radar'} />
        </div>
        <div className="feed-actions">
          {isLibrary ? (
            <>
              <RefreshFeedButton label="刷新列表" />
              <Link className="btn solid small" href="/workbench/issue">
                生成周报
              </Link>
              <Link className="btn small" href="/trends">
                趋势
              </Link>
              <Link className="btn small" href="/settings">
                调整口味
              </Link>
            </>
          ) : (
            <>
              <RefreshFeedButton />
              <form action={createRadarShareAction}>
                <input type="hidden" name="snapshot" value={shareSnapshot} />
                <button className="btn quiet small" type="submit">
                  分享雷达
                </button>
              </form>
              <Link className="btn solid small" href="/workbench/copilot">
                问雷达
              </Link>
              <Link className="btn small" href="/workbench/watch">
                调整目标
              </Link>
              <Link className="btn small" href="/workbench/maintain">
                维护周报
              </Link>
            </>
          )}
        </div>
      </section>

      <QueryToast
        code={params.err}
        paramKey="err"
        messages={{ invalid: '这条内容已失效，请刷新后重试。' }}
      />
      {params.marked === '1' ? <div className="notice success">已标记完成。</div> : null}

      {showOnboarding ? (
        <section className="onboarding-panel">
          <div className="onboarding-head">
            <div>
              <p className="eyebrow">新手引导</p>
              <h2>把雷达调到你的频道</h2>
              <p className="muted small">
                已完成 {onboardingDone} / {onboardingSteps.length}。完成这些步骤后，推荐会更贴近你正在做的事。
              </p>
            </div>
            <form action={dismissOnboardingAction}>
              <input type="hidden" name="returnTo" value={returnTo} />
              <button className="btn quiet small" type="submit">
                暂时隐藏
              </button>
            </form>
          </div>
          <ol className="onboarding-list">
            {onboardingSteps.map((step, index) => (
              <li className={step.done ? 'onboarding-item done' : 'onboarding-item'} key={step.key}>
                <span className="onboarding-check">{step.done ? '✓' : index + 1}</span>
                <span className="onboarding-copy">
                  <strong>{step.label}</strong>
                  <span className="muted small">{step.hint}</span>
                </span>
                {step.done ? (
                  <span className="muted small">已完成</span>
                ) : (
                  <Link className="btn quiet small" href={step.href}>
                    {step.cta}
                  </Link>
                )}
              </li>
            ))}
          </ol>
        </section>
      ) : null}

      {githubAuthInvalid ? (
        <section className="notice auth-warning">
          <div>
            <p>
              <strong>GitHub 授权已失效。</strong>
              实时搜索、仓库同步和仓库管理都会暂停，重新登录即可恢复。
            </p>
          </div>
          <form action={signInGithubAction} className="inline-action">
            <input type="hidden" name="redirectTo" value="/feed" />
            <button className="btn small" type="submit">
              重新登录 GitHub
            </button>
          </form>
        </section>
      ) : null}

      {emptyPool ? (
        <section className="notice empty-pool-notice">
          <p>
            <strong>候选池还没有数据。</strong>
            {admin
              ? ' 可以立即采集一批候选仓库；worker 也会每 6 小时自动补充。'
              : ' 管理员配置或等待后台采集后，这里会出现推荐。'}
          </p>
          {admin ? (
            <form action={enqueueDiscoveryAction} className="inline-action">
              <button className="btn solid small" type="submit">
                立即采集候选仓库
              </button>
            </form>
          ) : null}
        </section>
      ) : null}

      {isLibrary ? (
        <>
          {topTopics.length > 0 ? (
            <div className="chips">
              {topTopics.map(([topic, weight]) => (
                <span className="chip" key={topic}>
                  {topic} · {Math.round(weight * 100)}%
                </span>
              ))}
            </div>
          ) : null}

          <section className="brief-panel">
            <div className="brief-head">
              <span className="eyebrow">今日简报</span>
              <Link className="btn quiet small" href="/workbench/issue">
                {latestDraft ? '阅读完整周报' : '生成周报'}
              </Link>
            </div>
            <ol className="brief-list">
              {briefItems.map((item, index) => (
                <li key={index}>{item}</li>
              ))}
            </ol>
            {latestDraft ? <p className="brief-source">来自《{latestDraft.title}》</p> : null}
          </section>

          {releases.length > 0 ? (
            <section className="update-panel">
              <h2>关注项目的更新</h2>
              <ul className="update-list">
                {releases.map((event) => (
                  <li key={`${event.repoFullName}:${event.tag}`}>
                    <a href={event.url ?? '#'} target="_blank" rel="noreferrer">
                      {event.repoFullName} {event.tag}
                    </a>
                    {event.publishedAt ? (
                      <span className="update-tag">
                        {new Date(event.publishedAt).toLocaleDateString('zh-CN')}
                      </span>
                    ) : null}
                    {event.name ? <span className="muted small">{event.name}</span> : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <form action="/feed" method="get" className="feed-search">
            <input type="hidden" name="tab" value="library" />
            {filters.verified ? <input type="hidden" name="verified" value="1" /> : null}
            {filters.release ? <input type="hidden" name="release" value="1" /> : null}
            {filters.rising ? <input type="hidden" name="rising" value="1" /> : null}
            {filters.language ? <input type="hidden" name="language" value={filters.language} /> : null}
            <input
              className="input"
              type="search"
              name="q"
              defaultValue={query}
              placeholder="搜索名称、描述、语言或 topic"
              spellCheck={false}
            />
            <button className="btn small" type="submit">
              搜索
            </button>
            {query ? (
              <Link className="btn quiet small" href={buildFilterHref(filters, {}, { limit: libraryLimit })}>
                清除搜索
              </Link>
            ) : null}
          </form>

          <div className="filter-bar">
            <span className="filter-label">筛选</span>
            <Link
              className={filters.verified ? 'chip toggle active' : 'chip toggle'}
              href={filterHref({ verified: filters.verified ? null : '1' })} scroll={false}
            >
              已验证
            </Link>
            <Link
              className={filters.release ? 'chip toggle active' : 'chip toggle'}
              href={filterHref({ release: filters.release ? null : '1' })} scroll={false}
            >
              有新版本
            </Link>
            <Link
              className={filters.rising ? 'chip toggle active' : 'chip toggle'}
              href={filterHref({ rising: filters.rising ? null : '1' })} scroll={false}
            >
              上升中
            </Link>
            {languageOptions.map((language) => (
              <Link
                key={language}
                className={filters.language === language ? 'chip toggle active' : 'chip toggle'}
                href={filterHref({ language: filters.language === language ? null : language })} scroll={false}
              >
                {language}
              </Link>
            ))}
            {hasFilters ? (
              <Link className="chip toggle" href="/feed?tab=library">
                清除
              </Link>
            ) : null}
            <span className="filter-count">{filteredRepos.length} 个结果</span>
          </div>

          <p className="muted small">
            已收藏 {savedCount} · 已隐藏 {hiddenCount}
          </p>

          {diversified.length === 0 ? (
            <div className="empty">
              <p>{repos.length === 0 ? '候选池还没有数据。' : '没有符合筛选条件的仓库。'}</p>
              <p className="small">
                {repos.length === 0
                  ? '管理员可以在设置页刷新候选池，或等待 worker 自动采集。'
                  : '试试清除筛选，或等下一轮采集/富化。'}
              </p>
              {hasFilters ? (
                <Link className="btn small" href="/feed?tab=library">
                  清除筛选
                </Link>
              ) : null}
            </div>
          ) : (
            groups.map((group) => (
              <section className="topic-group" key={group.topic}>
                <div className="topic-head">
                  <h2>{group.topic}</h2>
                  <span>{group.repos.length} 个</span>
                </div>
                <div className="repo-grid">
                  {group.repos.map((repo) => {
                    const evidence = coStarEvidence.get(repo.fullName)
                    return (
                      <div key={repo.fullName}>
                        <RepoCard
                          repo={repo}
                          showScore
                          breakdown={repo.scoreBreakdown}
                          feedback={feedback.get(repo.fullName)}
                          starred={starred.has(repo.fullName)}
                        />
                        {evidence && evidence.sharedCount >= COSTAR_MIN_SHARED ? (
                          <div className="chips">
                            <span className="chip used">
                              与 {evidence.matchedRepos} 个你 star 过的仓库共享{' '}
                              {evidence.sharedCount} 个 star 者
                            </span>
                          </div>
                        ) : null}
                      </div>
                    )
                  })}
                </div>
              </section>
            ))
          )}
          {filteredRepos.length > diversified.length ? (
            <div className="feed-more">
              <Link className="btn small" href={filterHref({}, libraryLimit + 30)} scroll={false}>
                加载更多
              </Link>
              <span className="muted small">
                已显示 {diversified.length} / {filteredRepos.length}
              </span>
            </div>
          ) : null}
        </>
      ) : (
        <>
          {radarMode !== 'new' ? (
            <section className="radar-section" id="radar-opportunities">
              <div className="radar-section-head">
                <div>
                  <h2>
                    {radarMode === 'focus'
                      ? '先处理这些'
                      : radarMode === 'swap'
                        ? '工具链机会'
                        : radarMode === 'explore'
                          ? '值得顺藤摸瓜的线索'
                          : '今天先处理这几件'}
                  </h2>
                  <p className="muted small">
                    {radarMode === 'explore'
                      ? '不一定直接相关，但可能打开新的方向。'
                      : '从维护周报、接入建议和关注代理里挑出最值得动手的，最多先看 3 件。'}
                  </p>
                </div>
                <div className="radar-section-actions">
                  <span className="radar-count">
                    {Math.min(opportunities.length, 3)} / {opportunities.length} 条
                  </span>
                  <Link className="btn quiet small" href="/library">
                    查看全部
                  </Link>
                </div>
              </div>
              {opportunities.length > 0 ? (
                <div className="opportunity-grid">
                  {opportunities.slice(0, 3).map((opportunity) => (
                    <article className="opportunity-card" key={opportunity.key}>
                      <div className="opportunity-head">
                        <span className={`chip ${opportunity.kind === 'dependency' ? 'release' : 'used'}`}>
                          {OPPORTUNITY_LABEL[opportunity.kind]}
                        </span>
                        <span className="muted small">{opportunity.evidence[0]}</span>
                      </div>
                      <h3>{opportunity.title}</h3>
                      <p className="muted">{opportunity.detail}</p>
                      <div className="chips">
                        {opportunity.evidence.slice(1).map((evidence) => (
                          <span className="chip subtle" key={evidence}>
                            {evidence}
                          </span>
                        ))}
                      </div>
                      <div className="opportunity-actions">
                        <Link className="btn small" href={opportunity.href}>
                          去处理
                        </Link>
                        {opportunity.repo ? (
                          <a
                            className="btn quiet small"
                            href={`https://github.com/${opportunity.repo}`}
                            target="_blank"
                            rel="noreferrer"
                          >
                            看项目
                          </a>
                        ) : null}
                        <FeedDismissButton
                          itemKey={opportunity.key}
                          kind={opportunity.kind}
                          returnTo={opportunityReturnTo}
                        />
                        <form action={markFeedItemDoneAction} className="inline-form">
                          <input type="hidden" name="itemKey" value={opportunity.key} />
                          <input type="hidden" name="kind" value={opportunity.kind} />
                          <input type="hidden" name="returnTo" value={opportunityReturnTo} />
                          <button className="btn quiet small" type="submit">
                            标记完成
                          </button>
                        </form>
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="radar-empty">
                  <p>这个模式下暂时没有可以推进的事。</p>
                  <p className="small">
                    切回「综合」，或者先让 AI 看一眼你的项目。
                  </p>
                  <div className="radar-empty-actions">
                    <Link className="btn small" href="/workbench/maintain">
                      生成维护周报
                    </Link>
                    <Link className="btn small" href="/workbench/integrations">
                      生成接入建议
                    </Link>
                  </div>
                </div>
              )}
            </section>
          ) : null}

          {depsIndexEnabled() && projects.length > 0 ? (
            <section className="radar-section" id="radar-deps">
              <div className="radar-section-head">
                <div>
                  <h2>依赖重合</h2>
                  <p className="muted small">
                    和你维护中的项目用了同一批库，可能直接接上现有技术栈。
                  </p>
                </div>
                <div className="radar-section-actions">
                  <span className="radar-count">{dependencyCandidates.length} 个候选</span>
                </div>
              </div>
              {dependencyCandidates.length > 0 ? (
                <div className="opportunity-grid">
                  {dependencyCandidates.map((candidate) => (
                    <article className="opportunity-card" key={candidate.repoFullName}>
                      <div className="opportunity-head">
                        <Link className="repo-name" href={`/r/${candidate.repoFullName}`}>
                          {candidate.repoFullName}
                        </Link>
                        <span className="muted small">{candidate.overlap} / 你的依赖</span>
                      </div>
                      <div className="chips">
                        <span className="chip used">依赖 {candidate.overlap} 个相同库</span>
                        {candidate.shared.slice(0, 3).map((dep) => (
                          <span className="chip subtle" key={dep}>
                            {dep.split(':').slice(1).join(':') || dep}
                          </span>
                        ))}
                      </div>
                      <div className="opportunity-actions">
                        <Link className="btn small" href={`/r/${candidate.repoFullName}`}>
                          看项目
                        </Link>
                      </div>
                    </article>
                  ))}
                </div>
              ) : (
                <div className="radar-empty">
                  <p>依赖数据积累中。</p>
                  <p className="small">
                    后台正在为已收录项目补抓项目清单，积累到足够重合后会出现在这里。
                  </p>
                </div>
              )}
            </section>
          ) : null}

          <section className="radar-section" id="radar-gems">
            <div className="radar-section-head">
              <div>
                <h2>
                  {radarMode === 'focus'
                    ? '顺带看一眼'
                    : radarMode === 'new'
                      ? '最近冒出来的项目'
                      : radarMode === 'explore'
                        ? '可能打开新方向的项目'
                        : radarMode === 'swap'
                          ? '工具链候选'
                          : '隐藏宝石'}
                </h2>
                <p className="muted small">
                  {radarMode === 'new'
                    ? '创建于最近一年、仍在活跃更新，优先排除大厂和清单类项目。'
                    : '小而活跃、和你正在做的事相关；已排除大厂官方仓库和清单/教程类项目。'}
                  {strictFeedback && radarMode !== 'explore' && radarMode !== 'new'
                    ? ' 已根据你的「不感兴趣」原因收紧筛选。'
                    : ''}
                </p>
              </div>
              <div className="radar-section-actions">
                <span className="radar-count">{gemPoolSize} 个候选</span>
                {gemPoolSize > gems.length ? (
                  <Link className="btn quiet small" href={`/feed?seed=${nextSeed}`} scroll={false}>
                    换一批
                  </Link>
                ) : null}
                <Link className="btn quiet small" href="/feed?tab=library" scroll={false}>
                  查看全部候选
                </Link>
              </div>
            </div>
            {gems.length > 0 ? (
              <div className="gem-grid">
                {gems.map((gem) => (
                  <article className="gem-card" key={gem.repo.fullName}>
                    <div className="gem-head">
                      <div className="gem-title">
                        <a href={gem.repo.htmlUrl} target="_blank" rel="noreferrer" className="repo-name">
                          {gem.repo.fullName}
                        </a>
                        <span className="gem-source">{gem.source === 'search' ? '刚发现' : '已收录'}</span>
                      </div>
                      <span className="repo-stars">★ {gem.repo.stars}</span>
                    </div>
                    <div className="gem-description">
                      <p className="gem-desc">
                        {gem.descriptionZh || gem.repo.description || '暂无描述'}
                      </p>
                      {gem.descriptionZh && gem.repo.description ? (
                        <details className="gem-original">
                          <summary>查看英文原文</summary>
                          <p>{gem.repo.description}</p>
                        </details>
                      ) : null}
                    </div>
                    <div className="chips">
                      {gem.reasons.slice(0, 3).map((reason) => (
                        <span className="chip used" key={reason}>
                          {reason}
                        </span>
                      ))}
                      {gem.reasons.length > 3 ? (
                        <span className="chip subtle">+{gem.reasons.length - 3}</span>
                      ) : null}
                    </div>
                    <div className="gem-foot">
                      <div className="gem-meta-line">
                        <span>{gem.repo.language ?? '未知语言'}</span>
                        <FeedDismissButton
                          itemKey={`gem:${gem.repo.fullName}`}
                          kind="gem"
                          returnTo={gemReturnTo}
                          triggerClassName="link-button gem-dismiss-link"
                          label="不感兴趣"
                        />
                      </div>
                      <div className="gem-actions">
                        {gem.source === 'library' ? (
                          <Link className="btn small" href={`/r/${gem.repo.fullName}`}>
                            详情
                          </Link>
                        ) : (
                          <a
                            className="btn small"
                            href={gem.repo.htmlUrl}
                            target="_blank"
                            rel="noreferrer"
                          >
                            GitHub
                          </a>
                        )}
                        <form action={markFeedItemDoneAction} className="inline-form">
                          <input type="hidden" name="itemKey" value={`gem:${gem.repo.fullName}`} />
                          <input type="hidden" name="kind" value="gem" />
                          <input type="hidden" name="returnTo" value={gemReturnTo} />
                          <button className="btn quiet small" type="submit">
                            已接入
                          </button>
                        </form>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            ) : (
              <div className="radar-empty">
                <p>暂时没有发现足够可靠的隐藏宝石。</p>
                <p className="small">
                  配置 GitHub token 后会现场搜索；也可以先在趋势页或采集任务里补充候选。
                </p>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  )
}

function activeLabel(owned: number | undefined): string {
  return owned ? ` + ${owned} 个活跃仓库` : ''
}
