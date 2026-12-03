import {
  addSubscription,
  buildTasteProfile,
  COSTAR_BUDGET_KEY,
  COSTAR_DEFERRED_KEY,
  COSTAR_FETCHED_KEY,
  ensureUser,
  saveManifest,
  saveStargazerSamples,
  setFeedback,
  updateEnrichment,
  upsertRepo,
  upsertUserProject,
  type DbPool,
} from '@repo-radar/core'

interface DemoRepo {
  fullName: string
  description: string
  language: string
  topics: string[]
  stars: number
  qualityScore: number
  verdict: 'recommend' | 'watch'
  summary: string
  reason: string
}

/** 演示数据：真实存在的仓库 + 中文摘要，方便没有模型 Key 的实例也有内容。 */
const DEMO_REPOS: DemoRepo[] = [
  {
    fullName: 'colinhacks/zod',
    description: 'TypeScript-first schema validation with static type inference',
    language: 'TypeScript',
    topics: ['typescript', 'validation', 'schema'],
    stars: 36_000,
    qualityScore: 0.9,
    verdict: 'recommend',
    summary: '以 TypeScript 类型推导为核心的 schema 校验库，适合做 API 入参和配置校验。',
    reason: '类型安全、生态成熟，接入成本低。',
  },
  {
    fullName: 'drizzle-team/drizzle-orm',
    description: 'Headless TypeScript ORM with a drizzle of SQL',
    language: 'TypeScript',
    topics: ['orm', 'typescript', 'sql', 'postgres'],
    stars: 31_000,
    qualityScore: 0.86,
    verdict: 'recommend',
    summary: '偏 SQL 的 TypeScript ORM，查询可组合、迁移可读，适合已有的 Postgres 项目。',
    reason: '类型推导和 SQL 控制力平衡，适合渐进迁移。',
  },
  {
    fullName: 'modelcontextprotocol/servers',
    description: 'Reference servers for the Model Context Protocol',
    language: 'TypeScript',
    topics: ['mcp', 'ai', 'agents', 'llm'],
    stars: 52_000,
    qualityScore: 0.82,
    verdict: 'recommend',
    summary: 'MCP 官方参考实现集合，覆盖文件系统、Git、搜索等常见工具接入。',
    reason: '想给自己的应用加 MCP 工具时可以直接抄结构。',
  },
  {
    fullName: 'openai/openai-node',
    description: 'Official JavaScript/TypeScript library for the OpenAI API',
    language: 'TypeScript',
    topics: ['openai', 'sdk', 'llm'],
    stars: 12_000,
    qualityScore: 0.8,
    verdict: 'recommend',
    summary: 'OpenAI 官方 Node SDK，包含流式响应、工具调用和结构化输出。',
    reason: '需要兼容多模型时可以作为接口层参考。',
  },
  {
    fullName: 'shadcn-ui/ui',
    description: 'Beautifully designed components you can copy and paste into your apps',
    language: 'TypeScript',
    topics: ['react', 'components', 'tailwind', 'design-system'],
    stars: 84_000,
    qualityScore: 0.84,
    verdict: 'recommend',
    summary: '可复制到项目里的 React 组件集合，基于 Radix 和 Tailwind，不绑定运行时。',
    reason: '适合想要可控样式、又不想引入完整组件库的项目。',
  },
  {
    fullName: 'tailwindlabs/tailwindcss',
    description: 'A utility-first CSS framework for rapid UI development',
    language: 'TypeScript',
    topics: ['css', 'tailwind', 'design-system'],
    stars: 87_000,
    qualityScore: 0.85,
    verdict: 'recommend',
    summary: '工具类 CSS 框架，配合组件库能快速统一界面。',
    reason: '生态和文档成熟，团队协作成本低。',
  },
  {
    fullName: 'vercel/next.js',
    description: 'The React Framework for the Web',
    language: 'TypeScript',
    topics: ['react', 'nextjs', 'web', 'framework'],
    stars: 135_000,
    qualityScore: 0.88,
    verdict: 'recommend',
    summary: 'React 全栈框架，App Router 提供 Server Components、流式渲染和缓存控制。',
    reason: '本项目自身就在用，适合作为长线参考。',
  },
  {
    fullName: 'oven-sh/bun',
    description: 'Incredibly fast JavaScript runtime, bundler, test runner, and package manager',
    language: 'Zig',
    topics: ['runtime', 'javascript', 'bundler'],
    stars: 78_000,
    qualityScore: 0.78,
    verdict: 'watch',
    summary: '集运行时、包管理、测试和打包于一体的 JavaScript 工具链。',
    reason: '性能亮眼，但生产替换需要评估兼容性。',
  },
  {
    fullName: 'langchain-ai/langchainjs',
    description: 'Build context-aware reasoning applications',
    language: 'TypeScript',
    topics: ['llm', 'agents', 'rag', 'typescript'],
    stars: 16_000,
    qualityScore: 0.74,
    verdict: 'watch',
    summary: 'LLM 应用编排框架，覆盖 RAG、工具调用和 agent 流程。',
    reason: '抽象层较重，适合先对照自己的编排方案。',
  },
  {
    fullName: 'sindresorhus/execa',
    description: 'Process execution for humans',
    language: 'JavaScript',
    topics: ['cli', 'nodejs', 'process'],
    stars: 8_000,
    qualityScore: 0.76,
    verdict: 'watch',
    summary: 'Node 里更好用的子进程封装，跨平台处理信号和输出。',
    reason: '写 CLI 或调用构建工具时值得参考。',
  },
]

/**
 * 依赖重合演示数据：3 个仓库的项目清单。
 * demo 用户维护 `shadcn-ui/ui`，它和 `vercel/next.js` 共享 react / zod / next 三个运行依赖，
 * 因此 feed 的「依赖重合」区块会出现「依赖 3 个相同库」；`tailwindlabs/tailwindcss` 只共享
 * 一个（npm:zod），被 minOverlap=3 过滤掉，用来演示「重合不足不展示」。
 */
const DEMO_MANIFESTS: { fullName: string; deps: string[] }[] = [
  { fullName: 'shadcn-ui/ui', deps: ['npm:react', 'npm:zod', 'npm:next', 'npm:tailwindcss'] },
  { fullName: 'vercel/next.js', deps: ['npm:react', 'npm:zod', 'npm:next', 'npm:typescript'] },
  { fullName: 'tailwindlabs/tailwindcss', deps: ['npm:zod', 'npm:jiti', 'npm:lightningcss'] },
]

/**
 * 共同 star 者演示样本：25 个虚构登录名同时 star 了 `colinhacks/zod` 和 `vercel/next.js`，
 * 刚好过 COSTAR_MIN_SHARED(20) 门槛，详情页「找相似」和 feed 的 co-star 证据都有数据。
 * 用固定前缀，删除时可以和真实抓取的样本区分开。
 *
 * feed 的证据还需要 demo-radar 自己有 star：见下面 DEMO_USER_STARS。
 */
const COSTAR_DEMO_PREFIX = 'costar-demo-'
const COSTAR_SHARED_LOGINS = Array.from(
  { length: 25 },
  (_, index) => `${COSTAR_DEMO_PREFIX}${String(index + 1).padStart(2, '0')}`,
)
const COSTAR_SAMPLE_REPOS = ['colinhacks/zod', 'vercel/next.js']

/**
 * demo-radar 的 10 条 star：首条是共同 star 者的样本侧，让 `vercel/next.js` 作为候选算出
 * 25 个共同 star 者；`vercel/next.js` 必须留在候选侧，交集查询会排除用户已 star 的候选。
 * 其余 9 条用池外仓库，避免把演示池仓库标成「已 star」而从隐藏宝石里整批排除。
 */
const DEMO_USER_STARS = [
  'colinhacks/zod',
  'facebook/react',
  'microsoft/TypeScript',
  'nodejs/node',
  'denoland/deno',
  'vitejs/vite',
  'rust-lang/rust',
  'golang/go',
  'kubernetes/kubernetes',
  'redis/redis',
]

export interface DemoSeedResult {
  repos: number
  user: string
  projects: number
  manifests: number
  stargazers: number
  userStars: number
}

/**
 * 幂等演示数据：仓库、star 快照、demo 用户画像、收藏、订阅和两个「维护中」项目，
 * 外加三个发现信号源的样本——3 个仓库的项目清单（依赖重合）、25 个共同 star 者（co-star）
 * 和 demo 用户的 10 条 star 记录（让 co-star 交集有输入）。
 * 只用于自托管 demo / 截图，不代表真实归属。
 */
export async function runDemoSeed(pool: DbPool): Promise<DemoSeedResult> {
  for (const repo of DEMO_REPOS) {
    const [owner, name] = repo.fullName.split('/')
    if (!owner || !name) continue
    const { id } = await upsertRepo(pool, {
      fullName: repo.fullName,
      owner,
      name,
      description: repo.description,
      htmlUrl: `https://github.com/${repo.fullName}`,
      homepage: null,
      language: repo.language,
      topics: repo.topics,
      stars: repo.stars,
      forks: Math.round(repo.stars * 0.06),
      openIssues: Math.round(repo.stars * 0.004),
      license: 'MIT',
      archived: false,
      isFork: false,
      pushedAt: new Date().toISOString(),
      createdAt: '2020-01-01T00:00:00Z',
    })
    await updateEnrichment(pool, id, {
      summary: repo.summary,
      problem: '',
      audience: '',
      verdict: repo.verdict,
      reason: repo.reason,
      qualityScore: repo.qualityScore,
      qualityDetail: { seeded: true },
      readmeHash: null,
      embedding: null,
    })
    await pool.query(
      `INSERT INTO star_snapshots (repo_id, captured_on, stars)
       VALUES ($1, CURRENT_DATE - INTERVAL '7 days', $2)
       ON CONFLICT (repo_id, captured_on) DO UPDATE SET stars = EXCLUDED.stars`,
      [id, Math.round(repo.stars * 0.92)],
    )
  }

  const manifestCount = await seedManifests(pool)
  const stargazerCount = await seedStargazers(pool)

  const userId = await ensureUser(pool, {
    login: 'demo-radar',
    displayName: 'Demo Radar',
    avatarUrl: null,
    githubId: 999001,
  })
  const userStarCount = await seedUserStars(pool, userId)
  const profile = buildTasteProfile({
    starred: DEMO_REPOS.map((repo) => ({
      topics: repo.topics,
      language: repo.language,
      embedding: null,
      weight: 1,
      source: 'star' as const,
    })),
  })
  await pool.query(
    `UPDATE users SET profile = $2::jsonb, prefs = '{"radarMode":"balanced"}'::jsonb WHERE id = $1`,
    [userId, JSON.stringify(profile)],
  )

  await setFeedback(pool, userId, 'colinhacks/zod', 'save')
  await addSubscription(pool, userId, 'topic', 'llm')

  const projects = ['colinhacks/zod', 'shadcn-ui/ui']
  for (const repoFullName of projects) {
    await upsertUserProject(pool, userId, repoFullName, { source: 'owned', active: true })
  }

  return {
    repos: DEMO_REPOS.length,
    user: 'demo-radar',
    projects: projects.length,
    manifests: manifestCount,
    stargazers: stargazerCount,
    userStars: userStarCount,
  }
}

/**
 * 写入 demo-radar 的 10 条 star 记录（幂等），返回写入条数。
 * 必须包含 `colinhacks/zod`（共同 star 者的样本侧），且**不能**包含 `vercel/next.js`——
 * 交集查询会排除用户已 star 的候选仓库，两边都 star 会让 feed 的 co-star 证据落空。
 */
async function seedUserStars(pool: DbPool, userId: number): Promise<number> {
  await pool.query(
    `INSERT INTO user_stars (user_id, repo_full_name, starred_at)
     SELECT $1::bigint, name, now() FROM unnest($2::text[]) AS name
     ON CONFLICT (user_id, repo_full_name) DO NOTHING`,
    [userId, DEMO_USER_STARS],
  )
  return DEMO_USER_STARS.length
}

/**
 * 清理 T7/T8 遗留的 co-star 状态后重新写入演示样本。
 *
 * `repo_stargazers` 和 `app_settings` 里的 `costar.samples.fetched` / `costar.budget` /
 * `costar.deferredUntil` 必须成对重置：只清表会让 worker 依据账本里的抓取时间判定「样本新鲜」
 * 而不再补抓，出现「表空但账本新鲜」的长期空窗；只清账本又会让已抓过的仓库立刻重新排队。
 * 这里只动演示前缀的行和演示仓库的账本条目，不碰真实抓取的数据，保证 demo-seed 可重复执行。
 */
async function resetDemoCostarState(pool: DbPool): Promise<void> {
  await pool.query(`DELETE FROM repo_stargazers WHERE stargazer_login LIKE $1`, [
    `${COSTAR_DEMO_PREFIX}%`,
  ])
  await pool.query(
    `DELETE FROM co_star_cache WHERE repo_a = ANY($1::text[]) OR repo_b = ANY($1::text[])`,
    [COSTAR_SAMPLE_REPOS],
  )
  // 当日预算与延迟标记是全局计数器，重置演示数据时一并清掉，避免「昨天耗尽」的状态残留。
  await pool.query(`DELETE FROM app_settings WHERE key = ANY($1::text[])`, [
    [COSTAR_BUDGET_KEY, COSTAR_DEFERRED_KEY],
  ])
  // 逐仓库的抓取账本只摘掉演示仓库那几条，其余仓库保持不变。
  await pool.query(
    `UPDATE app_settings
     SET value = COALESCE(value - $2::text[], '{}'::jsonb), updated_at = now()
     WHERE key = $1`,
    [COSTAR_FETCHED_KEY, COSTAR_SAMPLE_REPOS],
  )
}

/** 写入 3 个仓库的项目清单（幂等 upsert），返回写入条数。 */
async function seedManifests(pool: DbPool): Promise<number> {
  for (const manifest of DEMO_MANIFESTS) {
    // content_hash 用确定性字符串：同一份演示数据重复执行不会因为哈希变化触发额外抓取。
    await saveManifest(
      pool,
      manifest.fullName,
      [...manifest.deps].sort(),
      `demo-seed:${manifest.deps.length}`,
      'ok',
    )
  }
  return DEMO_MANIFESTS.length
}

/**
 * 写入共同 star 者交叉样本（幂等 upsert），返回写入的样本行数。
 * 不写 co_star_cache：让首次查询自己算一遍并落缓存，更接近真实冷启动路径。
 */
async function seedStargazers(pool: DbPool): Promise<number> {
  await resetDemoCostarState(pool)
  // starred_at 取当前时间：`listReposNeedingSamples` 按「样本最新 star 时间 vs 账本抓取时间」
  // 判新鲜度，用旧时间会让 worker 立刻把这几个演示仓库重新排队抓取。
  const starredAt = new Date().toISOString()
  for (const fullName of COSTAR_SAMPLE_REPOS) {
    await saveStargazerSamples(
      pool,
      fullName,
      COSTAR_SHARED_LOGINS.map((login) => ({ login, starredAt })),
    )
  }
  return COSTAR_SAMPLE_REPOS.length * COSTAR_SHARED_LOGINS.length
}
