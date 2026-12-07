# RepoRadar 发掘增强实现计划（反向依赖 + Star 图谱 i2i）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 按 spec 交付两个发掘信号源：池内依赖索引（反向依赖）与 star 图谱 i2i（含详情页"找相似"），复用现有 ingest/ai_jobs/feed 管道。

**Architecture:** 新增 `packages/core/src/deps-index.ts`、`co-star.ts`（纯函数可单测）+ 一个迁移 0031；任务接入现有 `ai_jobs`（新 kind `manifest-index`、`star-sample`）；UI 只消费 core 查询函数。功能 1（Task 1–5）先行可独立发布，功能 2（Task 6–10，Task 11 收尾）随后。

**Tech Stack:** TypeScript、Postgres（GIN 索引）、vitest（单测/真库集成）、Playwright e2e、Next.js 16.4.3（App Router）。

**Spec:** `docs/superpowers/specs/2026-12-02-discovery-expansion-design.md`

## Global Constraints

- 分支：执行时从 `main` 新建 `feat/discovery-expansion`；agent 不得执行任何 git 写命令（commit/tag/stash），由主控按任务提交。
- 不新增 npm 依赖；manifest 解析复用 `packages/core/src/dependencies.ts` 的 `parseDependencySpecs`/`extractDependencies`（先读源码确认 dev 依赖标注，能排除则排除）。
- GitHub 请求一律经 `packages/core/src/github.ts` 的既有封装（token、超时、`GithubRateLimitError` 退避），不得裸 `fetch`。
- 迁移：新增 `packages/core/src/db/migrations/0031_discovery_expansion.sql`；禁止修改已应用迁移（checksum 追踪）。
- 集成测试模式：`packages/core/tests/integration/`（`createTestPool` 独立 schema，需 `TEST_DATABASE_URL=postgres://radar:radar@localhost:5433/radar`）；单测放 `packages/core/tests/unit/`。
- 不写解释性注释（WHY 非显然处最多一行）；中文 UI 文案；所有新能力带 env 开关，默认值见各任务。
- 冷启动诚实降级：任何新数据缺失时 UI 显示"数据积累中"或省略证据，不得空列表/报错。

## 文件结构

| 文件 | 职责 |
|---|---|
| `packages/core/src/db/migrations/0031_discovery_expansion.sql`（新） | 3 张表 + 索引 |
| `packages/core/src/deps-index.ts`（新） | manifest 归一化（纯）、索引写入、重合查询、高频依赖查询 |
| `packages/core/src/co-star.ts`（新） | stargazer 样本抓取（分页/截断）、预算记账（纯）、交集查询、缓存读写 |
| `packages/core/src/github.ts`（改） | 新增 `fetchStargazers`、`fetchRepoManifests`（contents API） |
| `packages/core/src/jobs.ts`（改） | `JobKind` 增 `'manifest-index' \| 'star-sample'` |
| `apps/worker/src/ai-jobs/handlers.ts`（改） | 两个新 kind 的 handler + dispatch |
| `apps/worker/src/worker.ts`（改） | 周期任务：缺 manifest 仓库补抓、曝光驱动的 star-sample 排队 |
| `packages/core/src/personalize.ts`（改） | `rankForUser` 增加可选 co-star 加成参数 |
| `apps/web/app/(app)/feed/page.tsx`（改） | "依赖重合的候选"区块 + 证据 chip |
| `apps/web/app/(app)/r/**`（改/新） | 详情页"找相似"按钮（server action + client 组件） |
| `apps/web/lib/discovery-extras.ts`（新） | web 侧聚合查询（供 feed/详情页调用，env 开关判断） |
| `.env.example`、`docs/DEPLOYMENT.md`、`CHANGELOG.md`、`docs/FEATURES.md` | 配置与文档 |
| `apps/worker/src/demo-seed.ts`（改）、`e2e/`（改/新） | 演示数据与 e2e |

---

### Task 1: 迁移 0031（3 表 + 索引）

**Files:**
- Create: `packages/core/src/db/migrations/0031_discovery_expansion.sql`
- Modify: `packages/core/tests/integration/db.test.ts`（迁移清单 +1）

**Interfaces:**
- Produces: 表 `repo_manifests(repo_full_name PK, content_hash, deps TEXT[], fetched_at, status)`；`repo_stargazers(repo_full_name, stargazer_login, starred_at, PK(repo,login))`；`co_star_cache(repo_a, repo_b, shared_count, sample_pairs, computed_at, PK(a,b))`。

- [ ] **Step 1: 写迁移 SQL**

```sql
CREATE TABLE IF NOT EXISTS repo_manifests (
  repo_full_name TEXT PRIMARY KEY,
  content_hash   TEXT NOT NULL,
  deps           TEXT[] NOT NULL DEFAULT '{}',
  fetched_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  status         TEXT NOT NULL DEFAULT 'ok'
);
CREATE INDEX IF NOT EXISTS repo_manifests_deps_gin ON repo_manifests USING GIN (deps);

CREATE TABLE IF NOT EXISTS repo_stargazers (
  repo_full_name  TEXT NOT NULL,
  stargazer_login TEXT NOT NULL,
  starred_at      TIMESTAMPTZ,
  PRIMARY KEY (repo_full_name, stargazer_login)
);
CREATE INDEX IF NOT EXISTS repo_stargazers_login ON repo_stargazers (stargazer_login);

CREATE TABLE IF NOT EXISTS co_star_cache (
  repo_a       TEXT NOT NULL,
  repo_b       TEXT NOT NULL,
  shared_count INT NOT NULL,
  sample_pairs INT NOT NULL,
  computed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (repo_a, repo_b)
);
```

- [ ] **Step 2: 集成测试**（追加到 `db.test.ts` 现有迁移计数用例 + 新用例）

```ts
it('0031 建出发现扩展表与索引且可重放', async () => {
  if (!pool) throw new Error('pool 未初始化')
  const tables = await pool.query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename = ANY($1)`,
    [['repo_manifests', 'repo_stargazers', 'co_star_cache']],
  )
  expect(tables.rows).toHaveLength(3)
  const idx = await pool.query(`SELECT 1 FROM pg_indexes WHERE indexname = 'repo_manifests_deps_gin'`)
  expect(idx.rowCount).toBe(1)
})
```

- [ ] **Step 3: 跑测试**：`TEST_DATABASE_URL=postgres://radar:radar@localhost:5433/radar pnpm test:db` → 全绿（迁移清单断言从 58 例基础上 +1 通过）。
- [ ] **Step 4: 验证幂等**：`pnpm db:migrate` 连续执行两次均成功。

### Task 2: manifest 归一化（纯函数）

**Files:**
- Create: `packages/core/src/deps-index.ts`（本任务只放归一化纯函数）
- Test: `packages/core/tests/unit/deps-index-parse.test.ts`

**Interfaces:**
- Consumes: `parseDependencySpecs(manifestName: string, manifest: string): DependencySpec[]`、`DependencyEcosystem = 'npm' | 'pypi' | 'go' | 'cargo'`（`packages/core/src/dependencies.ts`）。
- Produces: `normalizeManifestDeps(files: { name: string; content: string }[]): string[]` —— 返回去重排序后的 `ecosystem:name` 列表（如 `npm:react`），monorepo 多文件合并；无法解析的文件跳过。

- [ ] **Step 1: 失败测试**

```ts
import { describe, expect, it } from 'vitest'
import { normalizeManifestDeps } from '../../src/deps-index.js'

describe('normalizeManifestDeps', () => {
  it('合并 npm 与 pyproject，排除 dev 依赖（若解析器标注）并去重', () => {
    const deps = normalizeManifestDeps([
      { name: 'package.json', content: JSON.stringify({ dependencies: { react: '^18.0.0' }, devDependencies: { vitest: '^5.0.0' } }) },
      { name: 'pyproject.toml', content: '[project]\ndependencies = ["requests>=2"]\n' },
    ])
    expect(deps).toContain('npm:react')
    expect(deps).toContain('pypi:requests')
    expect(deps).not.toContain('npm:vitest')
    expect(new Set(deps).size).toBe(deps.length)
  })

  it('畸形文件跳过，不抛错', () => {
    expect(normalizeManifestDeps([{ name: 'package.json', content: '{oops' }])).toEqual([])
  })

  it('go.mod 与 Cargo.toml 归一化', () => {
    const deps = normalizeManifestDeps([
      { name: 'go.mod', content: 'module x\nrequire (\n  github.com/gin-gonic/gin v1.9.0\n)\n' },
      { name: 'Cargo.toml', content: '[dependencies]\nserde = "1"\n' },
    ])
    expect(deps).toContain('go:github.com/gin-gonic/gin')
    expect(deps).toContain('cargo:serde')
  })
})
```

- [ ] **Step 2: 跑测试确认失败**：`pnpm vitest run packages/core/tests/unit/deps-index-parse.test.ts` → FAIL（模块不存在）。
- [ ] **Step 3: 最小实现**：读 `dependencies.ts` 确认 `parseDependencySpecs` 是否携带 dev/kind 字段；有则过滤 dev，无则按 spec"默认排除 devDependencies"自行从 npm 的 `devDependencies` 键剔除。实现：

```ts
export function normalizeManifestDeps(files: { name: string; content: string }[]): string[] {
  const out = new Set<string>()
  for (const file of files) {
    let specs
    try {
      specs = parseDependencySpecs(file.name, file.content)
    } catch {
      continue
    }
    for (const spec of specs) {
      if ((spec as { kind?: string }).kind === 'dev') continue
      out.add(`${spec.ecosystem}:${spec.name}`)
    }
  }
  return [...out].sort()
}
```

（若 `DependencySpec` 无 `kind`，npm 文件先用 `JSON.parse` 取 `dependencies` + `peerDependencies` 键名，不走 `parseDependencySpecs`；在实现时按源码结构二选一，测试即规范。）

- [ ] **Step 4: 跑测试全绿**；`pnpm typecheck` 通过。

### Task 3: manifest 索引存储与重合查询

**Files:**
- Modify: `packages/core/src/deps-index.ts`
- Test: `packages/core/tests/integration/deps-index.test.ts`（新）

**Interfaces:**
- Produces:
  - `saveManifest(pool, fullName: string, deps: string[], contentHash: string, status?: 'ok' | 'no-manifest' | 'failed'): Promise<void>`（upsert；`status` 缺省 `ok`）
  - `findCoDependencyMatches(pool, seedDeps: string[], opts?: { minOverlap?: number; limit?: number }): Promise<{ repoFullName: string; overlap: number; shared: string[] }[]>`
  - `findFrequentPoolDeps(pool, opts?: { minCount?: number; limit?: number }): Promise<{ dep: string; repoCount: number }[]>`

- [ ] **Step 1: 失败集成测试**

```ts
it('findCoDependencyMatches 按重合数降序并过滤低重合', async () => {
  if (!pool) throw new Error('pool 未初始化')
  await saveManifest(pool, 'acme/a', ['npm:react', 'npm:zod', 'npm:next'], 'h1')
  await saveManifest(pool, 'acme/b', ['npm:react', 'npm:zod'], 'h2')
  await saveManifest(pool, 'acme/c', ['npm:react'], 'h3')
  const rows = await findCoDependencyMatches(pool, ['npm:react', 'npm:zod', 'npm:next'], { minOverlap: 2 })
  expect(rows.map((r) => r.repoFullName)).toEqual(['acme/a', 'acme/b'])
  expect(rows[0].overlap).toBe(3)
  expect(rows[1].shared.sort()).toEqual(['npm:react', 'npm:zod'])
})

it('findFrequentPoolDeps 统计出现次数', async () => {
  if (!pool) throw new Error('pool 未初始化')
  const rows = await findFrequentPoolDeps(pool, { minCount: 2 })
  expect(rows[0]).toMatchObject({ dep: 'npm:react', repoCount: 3 })
})
```

- [ ] **Step 2: 跑测试确认失败**（导出不存在）。
- [ ] **Step 3: 实现**（`deps` 为 `TEXT[]`，交集用 `&&` 走 GIN，重合数用 `cardinality(ARRAY(SELECT unnest(deps) INTERSECT SELECT unnest($1::text[])))`）：

```ts
export async function saveManifest(pool: DbPool, fullName: string, deps: string[], contentHash: string, status = 'ok'): Promise<void> {
  await pool.query(
    `INSERT INTO repo_manifests (repo_full_name, content_hash, deps, status, fetched_at)
     VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (repo_full_name) DO UPDATE
       SET content_hash = EXCLUDED.content_hash, deps = EXCLUDED.deps,
           status = EXCLUDED.status, fetched_at = now()`,
    [fullName, contentHash, deps, status],
  )
}

export async function findCoDependencyMatches(pool: DbPool, seedDeps: string[], opts: { minOverlap?: number; limit?: number } = {}) {
  const minOverlap = opts.minOverlap ?? 3
  const limit = opts.limit ?? 20
  const { rows } = await pool.query<{ repo_full_name: string; overlap: number; shared: string[] }>(
    `SELECT m.repo_full_name,
            shared.n AS overlap,
            ARRAY(SELECT unnest(m.deps) INTERSECT SELECT unnest($1::text[])) AS shared
     FROM repo_manifests m
     CROSS JOIN LATERAL (
       SELECT cardinality(ARRAY(SELECT unnest(m.deps) INTERSECT SELECT unnest($1::text[]))) AS n
     ) shared
     WHERE m.status = 'ok' AND m.deps && $1::text[]
     ORDER BY overlap DESC, m.repo_full_name
     LIMIT $2`,
    [seedDeps, limit],
  )
  return rows.filter((r) => r.overlap >= minOverlap)
    .map((r) => ({ repoFullName: r.repo_full_name, overlap: r.overlap, shared: r.shared }))
}

export async function findFrequentPoolDeps(pool: DbPool, opts: { minCount?: number; limit?: number } = {}) {
  const minCount = opts.minCount ?? 5
  const limit = opts.limit ?? 50
  const { rows } = await pool.query<{ dep: string; repo_count: string }>(
    `SELECT dep, count(*)::int AS repo_count FROM repo_manifests, unnest(deps) AS dep
     WHERE status = 'ok' GROUP BY dep HAVING count(*) >= $1
     ORDER BY repo_count DESC LIMIT $2`,
    [minCount, limit],
  )
  return rows.map((r) => ({ dep: r.dep, repoCount: Number(r.repo_count) }))
}
```

- [ ] **Step 4: 跑集成测试全绿** + `pnpm typecheck`。

### Task 4: GitHub manifest 抓取 + manifest-index 任务

**Files:**
- Modify: `packages/core/src/github.ts`（新增 `fetchRepoManifests`）
- Modify: `packages/core/src/jobs.ts`（`JobKind` 增 `'manifest-index'`）
- Modify: `apps/worker/src/ai-jobs/handlers.ts`（case + handler）
- Test: `packages/core/tests/unit/github-manifests.test.ts`（mock fetch）

**Interfaces:**
- Consumes: `GithubRateLimitError` 退避（T3 已有）；`normalizeManifestDeps`、`saveManifest`（Task 2/3）。
- Produces: `fetchRepoManifests(token, fullName): Promise<{ name: string; content: string }[]>`（依次查 `package.json`、`pyproject.toml`、`go.mod`、`Cargo.toml`，404 跳过）；`JobKind` 含 `'manifest-index'`；handler 处理 `payload: { repoFullName: string }`。

- [ ] **Step 1: 失败单测**：mock fetch 返回 200（package.json 内容）与 404（其余），断言 `fetchRepoManifests` 返回单文件；403 + `retry-after` 时抛出 `GithubRateLimitError`。
- [ ] **Step 2: 实现 `fetchRepoManifests`**：`GET https://api.github.com/repos/{full}/contents/{file}`（`Accept: application/vnd.github.raw+json`），经 `ghFetch`；结果 base64/raw 解码为字符串。
- [ ] **Step 3: JobKind + handler**：handlers.ts switch 增：

```ts
case 'manifest-index': {
  const { repoFullName } = job.payload as { repoFullName: string }
  const files = await fetchRepoManifests(token, repoFullName)
  const deps = normalizeManifestDeps(files)
  await saveManifest(pool, repoFullName, deps, hashContent(files), files.length ? 'ok' : 'no-manifest')
  return { deps: deps.length }
}
```

（`hashContent` 用 `crypto.createHash('sha256')` 拼接文件内容；token 取自现有 handler 的 token 获取模式。）

- [ ] **Step 4: 测试全绿**；`pnpm typecheck` + `pnpm test`。

### Task 5: 周期补抓 + 项目锚定 feed 区块（功能 1 收口）

**Files:**
- Modify: `apps/worker/src/worker.ts`（周期：为 `repo_manifests` 缺失/`fetched_at < now()-interval '14 days'` 的富化仓库入队 `manifest-index`，单轮上限 20，env `RADAR_DEPS_INDEX` 缺省 `1`）
- Create: `apps/web/lib/discovery-extras.ts`
- Modify: `apps/web/app/(app)/feed/page.tsx`（新区块）
- Test: `packages/core/tests/integration/deps-index-feed.test.ts`

**Interfaces:**
- Produces: `loadDependencyCandidates(userId): Promise<{ repoFullName: string; overlap: number; shared: string[] }[]>`——读 user_projects 的依赖种子（复用 `parseDependencySpecs` 的 lockfile 读取路径；无项目或无依赖返回 `[]`），调 `findCoDependencyMatches`，排除已在订阅/已 dismiss 的仓库。

- [ ] **Step 1: 失败测试**：真库写入用户项目 + manifest 数据，断言候选排序与"依赖 N 个相同库"证据文案生成（`overlap` 数字与库内一致）。
- [ ] **Step 2: 实现** `loadDependencyCandidates` + feed 页渲染区块（env `RADAR_DEPS_INDEX=0` 时整块不渲染）；空数据渲染"数据积累中"。
- [ ] **Step 3: 验证**：集成测试 + `pnpm --filter @repo-radar/web typecheck` + build。
- [ ] **Step 4: 功能 1 发布检查点**：`pnpm lint && pnpm test && pnpm typecheck` 全绿后由主控提交（此检查点允许先合入功能 1）。

### Task 6: stargazer 抓取（github.ts）+ 预算记账（纯）

**Files:**
- Modify: `packages/core/src/github.ts`（`fetchStargazers`）
- Create: `packages/core/src/co-star.ts`（本任务：预算纯函数）
- Test: `packages/core/tests/unit/co-star-budget.test.ts`

**Interfaces:**
- Produces:
  - `fetchStargazers(token, fullName, sampleLimit = 500): Promise<{ login: string; starredAt: string | null }[]>`（REST `/repos/{full}/stargazers?per_page=100&page=N`，`Accept: application/vnd.github.star+json`，`starred_at` 倒序即"最近"，最多 ceil(sampleLimit/100) 页，遇短页停止）
  - `computeDailyBudget(quotaRemaining: number, ratio = 0.25): number`（纯函数：`Math.floor(quotaRemaining * ratio)`，下限 0）
  - `trackBudget(counters: { used: number; date: string }, requests: number, today: string, budget: number): { used: number; date: string; allowed: boolean }`（跨日重置；`used + requests > budget` → `allowed: false` 且不累加）

- [ ] **Step 1: 失败单测**：`fetchStargazers` 分页（3 页 100/100/40 → 240 人，第 4 页不再请求）；403 抛 `GithubRateLimitError`；预算函数边界（`computeDailyBudget(4000)=1000`；跨日重置；超限拒绝）。
- [ ] **Step 2: 实现**；`starred_at` 仅当响应带该字段时记录（普通 stargazer 响应无时间，`Accept` 头用 `star+json` 才有）。
- [ ] **Step 3: 测试全绿** + `pnpm typecheck`。

### Task 7: star-sample 任务 + 曝光驱动排队

**Files:**
- Modify: `packages/core/src/jobs.ts`（`JobKind` 增 `'star-sample'`）
- Modify: `apps/worker/src/ai-jobs/handlers.ts`（handler：`payload: { repoFullName }` → `fetchStargazers` → upsert `repo_stargazers`（ON CONFLICT DO NOTHING）→ 写预算（`app_settings` 键 `costar.budget`））
- Modify: `apps/worker/src/worker.ts`（周期：读 `feed_impressions` 近 7 天曝光仓库，挑"无样本或最新样本 >14 天"的入队，单轮上限 5，env `RADAR_CO_STAR` 缺省 `0`）
- Test: `packages/core/tests/integration/co-star-samples.test.ts`

**Interfaces:**
- Consumes: `fetchStargazers`、曝光表 `feed_impressions`（存在则用；不存在改用 `feed_statuses` 的最近访问仓库，实现时先 `grep feed_impressions packages` 确认）。
- Produces: `saveStargazerSamples(pool, fullName, samples: { login: string; starredAt: string | null }[]): Promise<void>`；`listReposNeedingSamples(pool, opts?: { limit?: number; staleDays?: number }): Promise<string[]>`

- [ ] **Step 1: 失败集成测试**：写入样本后 `listReposNeedingSamples` 不再返回该仓库；14 天后重新返回；重复样本 upsert 幂等。
- [ ] **Step 2: 实现 + 预算门**：handler 先读预算计数，`allowed=false` 时抛可重试错误（任务回队次日执行，依靠现有 attempts 上限）。
- [ ] **Step 3: 测试全绿**；`pnpm typecheck` + `pnpm test`。

### Task 8: co-star 交集查询与缓存

**Files:**
- Modify: `packages/core/src/co-star.ts`
- Test: `packages/core/tests/integration/co-star-query.test.ts`

**Interfaces:**
- Produces:
  - `coStarForRepo(pool, repo: string, opts?: { minShared?: number; limit?: number; ttlHours?: number }): Promise<{ repoFullName: string; sharedCount: number; samplePairs: number }[]>`
  - `coStarForUser(pool, userId: number, candidates: string[], opts?: { minShared?: number; limit?: number }): Promise<Map<string, { sharedCount: number; samplePairs: number }>>`（返回"候选 → 你 star 过的仓库的共同 star 者数"）
  - 缓存读写内部化：命中 `co_star_cache` 且 `computed_at` 未过期（24h）直接返回；否则计算后 upsert（`repo_a/repo_b` 字典序规范化）。

- [ ] **Step 1: 失败集成测试**：造 3 仓库 × 交叉 stargazer 数据，断言 `coStarForRepo('x')` 按共享数降序、`minShared=20` 过滤生效、24h 内二次调用不重算（可用 `computed_at` 不变断言）、字典序规范化（`('b','a')` 与 `('a','b')` 同键）。
- [ ] **Step 2: 实现**（SQL：`SELECT s2.repo_full_name, count(*) FROM repo_stargazers s1 JOIN repo_stargazers s2 ON s1.stargazer_login = s2.stargazer_login WHERE s1.repo_full_name = $1 AND s2.repo_full_name <> $1 GROUP BY s2.repo_full_name`；`samplePairs` = 该对仓库样本量较小者）。
- [ ] **Step 3: 测试全绿**；`pnpm typecheck`。

### Task 9: feed 排序集成（co-star 加成）

**Files:**
- Modify: `packages/core/src/personalize.ts`（`rankForUser` 增可选参数 `coStarBoost?: Map<string, number>`，权重上限 0.1，仅证据不改基础分）
- Modify: `apps/web/lib/discovery-extras.ts`（`loadCoStarEvidence(userId, candidates)`，env `RADAR_CO_STAR=0` 时返回空）
- Modify: `apps/web/app/(app)/feed/page.tsx`（证据 chip："与 M 个你 star 过的仓库共享 K 个 star 者"，K<20 不展示）
- Test: `packages/core/tests/unit/personalize-costar.test.ts`

**Interfaces:**
- Consumes: `rankForUser` 现有签名（先读 `personalize.ts`/`feed-snapshots.ts:107` 调用点，参数以可选尾参追加，保持向后兼容）。

- [ ] **Step 1: 失败单测**：无 boost 时排序不变；有 boost 时仅在同分档内微调（断言基础分不变、boost 上限 0.1）。
- [ ] **Step 2: 实现 + UI**；冷启动（空 Map）零影响。
- [ ] **Step 3: 测试全绿**；`pnpm --filter @repo-radar/web typecheck`。

### Task 10: 详情页「找相似」实时精算

**Files:**
- Modify: `packages/core/src/co-star.ts`（`coStarExact(pool, repo, opts?: { maxStargazers?: number; maxPages?: number }): Promise<...>`：用户主动触发，分页上限 30 页/3000 人，结果与缓存合并）
- Modify: 仓库详情页路由（先定位 `apps/web/app/(app)/r/` 下具体组件）新增按钮 + server action
- Test: `packages/core/tests/unit/co-star-exact.test.ts`（mock fetch 分页与上限）

**Interfaces:**
- Produces: server action `findSimilarByCoStar(fullName: string): Promise<{ repoFullName: string; sharedCount: number }[]>`（限流：每用户 1 次/分钟，`app_settings` 或内存计数）。

- [ ] **Step 1: 失败单测**：分页至 `maxPages` 停止；请求数不超上限；无样本返回空数组（UI 文案"暂无可用的共同 star 者"）。
- [ ] **Step 2: 实现**（按钮三态：排队中/计算中/结果+证据；与现有 LLM 相似报告并列，不改写）。
- [ ] **Step 3: 测试全绿**；`pnpm --filter @repo-radar/web typecheck`；build。

### Task 11: 演示数据、e2e、文档与发布收口

**Files:**
- Modify: `apps/worker/src/demo-seed.ts`（补 `repo_manifests`/`repo_stargazers`/`co_star_cache` 演示数据：3 仓库、确定性样本）
- Create: `e2e/discovery-extras.spec.ts`
- Modify: `.env.example`、`docs/DEPLOYMENT.md`、`docs/FEATURES.md`、`CHANGELOG.md`、`README.md`/`README.zh-CN.md`（功能一句话）

**Interfaces:**
- Produces: e2e 覆盖：feed 出现"依赖 N 个相同库"证据 chip；详情页「找相似」按钮从排队提示到结果。

- [ ] **Step 1: demo-seed 数据**（幂等 upsert）。
- [ ] **Step 2: e2e 用例**（照 `e2e/auth.spec.ts` 模式，`AUTH_DEV_MODE=1`；数据缺失时 `test.skip` 而非 fail）。
- [ ] **Step 3: 文档**：`.env.example` 补 `RADAR_DEPS_INDEX=1`、`RADAR_CO_STAR=0`、`RADAR_CO_STAR_SAMPLE=500`、`RADAR_CO_STAR_BUDGET_RATIO=0.25`；DEPLOYMENT 说明 star 抓取预算与 worker 依赖；FEATURES 补两信号源；CHANGELOG `[Unreleased]` 两条；README 各一句。
- [ ] **Step 4: 验证**：`pnpm lint && pnpm test && TEST_DATABASE_URL=... pnpm test:db && pnpm typecheck && pnpm --filter @repo-radar/web build` 全绿；`npx playwright test --list` 含新用例。

---

## 收尾（主控执行）

1. 全量健康检查后按 Task 分组提交（功能 1：Task 1–5；功能 2：Task 6–11）。
2. 与用户确认发布顺序（功能 1 先合入，功能 2 默认关观察一周）。
3. 更新 ROADMAP 与记忆。

## Self-Review 记录

- 覆盖检查：spec §4 三表 → T1；§5.1 抓取/解析/查询 → T2/T3/T4/T5；§5.2 抓取/交集/加成/详情页 → T6–T10；§6 UI → T5/T9/T10；§7 测试验收 → 各任务 Step 1 测试 + T11 e2e；§8 发布 → T11 + 收尾。
- 已知风险：`parseDependencySpecs` 若不标注 dev 依赖，T2 需改用直接解析 npm 键名（计划已注明二选一，测试即规范）；曝光表名以代码实况为准（T7 已注明先 grep）。


