import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DbPool } from '../../src/db.js'
import {
  COSTAR_BUDGET_KEY,
  COSTAR_DEFERRED_KEY,
  coStarExact,
  isCostarDeferred,
  listReposNeedingSamples,
  sampleStargazers,
  saveStargazerSamples,
} from '../../src/co-star.js'
import { ensureUser } from '../../src/users.js'
import { createTestPool, dropTestDatabase, hasTestDatabase, truncateAll } from './setup.js'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function rateLimitResponse(remaining: number): Response {
  return jsonResponse({ resources: { core: { remaining } } })
}

function starPage(logins: string[], starredAt = '2026-12-01T00:00:00Z') {
  return logins.map((login) => ({ starred_at: starredAt, user: { login } }))
}

async function insertImpression(pool: DbPool, userId: number, repo: string): Promise<void> {
  await pool.query(
    `INSERT INTO feed_impressions (user_id, repo_full_name, last_seen_at)
     VALUES ($1, $2, now())
     ON CONFLICT (user_id, repo_full_name) DO UPDATE SET last_seen_at = now()`,
    [userId, repo],
  )
}

async function needingNames(pool: DbPool, opts: { limit?: number; staleDays?: number } = {}) {
  const targets = await listReposNeedingSamples(pool, opts)
  return targets.map((target) => target.fullName)
}

describe.skipIf(!hasTestDatabase)('co-star samples integration', () => {
  let pool: DbPool | undefined

  beforeAll(async () => {
    pool = await createTestPool()
  })

  afterAll(async () => {
    await pool?.end()
    await dropTestDatabase()
  })

  beforeEach(async () => {
    if (!pool) return
    await truncateAll(pool)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('saveStargazerSamples 按 login 幂等写入，重复与同批重复样本都不新增行', async () => {
    if (!pool) throw new Error('pool 未初始化')
    await saveStargazerSamples(pool, 'acme/a', [
      { login: 'alice', starredAt: '2026-12-01T00:00:00Z' },
      { login: 'alice', starredAt: '2026-11-01T00:00:00Z' },
      { login: 'bob', starredAt: null },
    ])
    await saveStargazerSamples(pool, 'acme/a', [
      { login: 'alice', starredAt: '2026-10-01T00:00:00Z' },
      { login: 'carol', starredAt: null },
    ])

    const { rows } = await pool.query<{ stargazer_login: string; starred_at: Date | null }>(
      `SELECT stargazer_login, starred_at FROM repo_stargazers
       WHERE repo_full_name = $1 ORDER BY stargazer_login`,
      ['acme/a'],
    )
    expect(rows.map((row) => row.stargazer_login)).toEqual(['alice', 'bob', 'carol'])
    expect(rows[0]?.starred_at?.toISOString()).toBe('2026-12-01T00:00:00.000Z')
  })

  it('空样本不写库', async () => {
    if (!pool) throw new Error('pool 未初始化')
    await saveStargazerSamples(pool, 'acme/a', [])
    const { rows } = await pool.query(`SELECT 1 FROM repo_stargazers`)
    expect(rows).toEqual([])
  })

  it('listReposNeedingSamples 区分无样本 / 新鲜 / 过期三态', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const userId = await ensureUser(pool, {
      login: 'tester',
      githubId: 99,
      displayName: 'Tester',
      avatarUrl: null,
    })
    await insertImpression(pool, userId, 'acme/missing')
    await insertImpression(pool, userId, 'acme/fresh')
    await insertImpression(pool, userId, 'acme/stale')

    await saveStargazerSamples(pool, 'acme/fresh', [
      { login: 'alice', starredAt: new Date().toISOString() },
    ])
    await saveStargazerSamples(pool, 'acme/stale', [
      { login: 'bob', starredAt: new Date(Date.now() - 20 * 86_400_000).toISOString() },
    ])

    const needed = await needingNames(pool, { limit: 10 })
    expect(needed).toContain('acme/missing')
    expect(needed).toContain('acme/stale')
    expect(needed).not.toContain('acme/fresh')

    const narrowed = await needingNames(pool, { limit: 10, staleDays: 30 })
    expect(narrowed).not.toContain('acme/stale')
    expect(narrowed).toContain('acme/missing')

    const emptied = await needingNames(pool, { limit: 10, staleDays: 0 })
    expect(emptied).toEqual(expect.arrayContaining(['acme/missing', 'acme/fresh']))
  })

  it('staleDays 边界：2 天前的样本在缺省 14 天内不算过期', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const userId = await ensureUser(pool, {
      login: 'tester',
      githubId: 99,
      displayName: 'Tester',
      avatarUrl: null,
    })
    await insertImpression(pool, userId, 'acme/recent')
    await saveStargazerSamples(pool, 'acme/recent', [
      { login: 'alice', starredAt: new Date(Date.now() - 2 * 86_400_000).toISOString() },
    ])

    expect(await needingNames(pool, { limit: 10 })).not.toContain('acme/recent')
    expect(await needingNames(pool, { limit: 10, staleDays: 1 })).toContain('acme/recent')
  })

  it('预算耗尽时返回延后结果而不抛错，也不消耗配额', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      expect(String(input)).toContain('/rate_limit')
      return rateLimitResponse(0)
    })
    vi.stubGlobal('fetch', fetchMock)

    const outcome = await sampleStargazers(pool, {
      fullName: 'acme/a',
      token: 'ghp_test',
      sampleLimit: 500,
    })
    expect(outcome.status).toBe('deferred')
    expect(outcome.saved).toBe(0)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const { rows } = await pool.query<{ value: { used: number } }>(
      `SELECT value FROM app_settings WHERE key = $1`,
      [COSTAR_BUDGET_KEY],
    )
    expect(Number(rows[0]?.value.used ?? 0)).toBe(0)
    expect(await isCostarDeferred(pool)).toBe(true)
  })

  it('手动 coStarExact 被预算拒绝时不写 costar.deferredUntil，后台调度不受影响', async () => {
    if (!pool) throw new Error('pool 未初始化')
    // WHY 预算拒绝 = /rate_limit 返回 0 额度；此时不应消耗抓取请求，也不应把全局延后标记落库
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      expect(String(input)).toContain('/rate_limit')
      return rateLimitResponse(0)
    })
    vi.stubGlobal('fetch', fetchMock)

    const pairs = await coStarExact(pool, 'acme/a', { token: 'ghp_test', today: '2026-12-03' })

    expect(pairs).toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const { rows } = await pool.query(`SELECT 1 FROM app_settings WHERE key = $1`, [
      COSTAR_DEFERRED_KEY,
    ])
    expect(rows).toEqual([])
    expect(await isCostarDeferred(pool)).toBe(false)
  })

  it('预算内抓取按实际页数记账并写入样本', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes('/rate_limit')) return rateLimitResponse(4000)
      const page = new URL(url).searchParams.get('page') ?? '1'
      if (page === '1') return jsonResponse(starPage(['u1', 'u2']))
      return jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)

    const outcome = await sampleStargazers(pool, {
      fullName: 'acme/a',
      token: 'ghp_test',
      sampleLimit: 500,
      today: '2026-12-03',
    })
    expect(outcome.status).toBe('ok')
    expect(outcome.saved).toBe(2)
    expect(outcome.pages).toBe(1)

    const { rows } = await pool.query<{ value: { date: string; used: number } }>(
      `SELECT value FROM app_settings WHERE key = $1`,
      [COSTAR_BUDGET_KEY],
    )
    expect(rows[0]?.value).toEqual({ date: '2026-12-03', used: 1 })
  })

  it('404 仓库记终止态，不再出现在待抓取列表', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const userId = await ensureUser(pool, {
      login: 'tester',
      githubId: 99,
      displayName: 'Tester',
      avatarUrl: null,
    })
    await insertImpression(pool, userId, 'acme/gone')
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes('/rate_limit')) return rateLimitResponse(4000)
      return jsonResponse({ message: 'Not Found' }, 404)
    })
    vi.stubGlobal('fetch', fetchMock)

    const outcome = await sampleStargazers(pool, {
      fullName: 'acme/gone',
      token: 'ghp_test',
      sampleLimit: 100,
      today: '2026-12-03',
    })
    expect(outcome.status).toBe('not-found')
    expect(outcome.pages).toBe(0)
    expect(await needingNames(pool, { limit: 10 })).not.toContain('acme/gone')
  })

  it('候选按曝光时间/推送时间分别排序，用户项目不挤掉曝光仓库，且带出 ownerUserId', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const exposedUser = await ensureUser(pool, {
      login: 'exposed',
      githubId: 101,
      displayName: 'Exposed',
      avatarUrl: null,
    })
    const projectUser = await ensureUser(pool, {
      login: 'projector',
      githubId: 102,
      displayName: 'Projector',
      avatarUrl: null,
    })
    await pool.query(
      `INSERT INTO feed_impressions (user_id, repo_full_name, last_seen_at)
       VALUES ($1, 'yyy/exposed', now() - INTERVAL '2 hours'),
              ($1, 'zzz/exposed', now())`,
      [exposedUser],
    )
    await pool.query(
      `INSERT INTO user_projects (user_id, repo_full_name, active, last_pushed_at)
       VALUES ($1, $2, TRUE, now() - INTERVAL '90 days')`,
      [projectUser, 'aaa/project'],
    )

    const targets = await listReposNeedingSamples(pool, { limit: 2 })
    expect(targets.map((target) => target.fullName)).toEqual(['zzz/exposed', 'yyy/exposed'])
    expect(targets.every((target) => target.ownerUserId === null)).toBe(true)

    const all = await listReposNeedingSamples(pool, { limit: 50 })
    const project = all.find((target) => target.fullName === 'aaa/project')
    expect(project?.ownerUserId).toBe(projectUser)
  })
})
