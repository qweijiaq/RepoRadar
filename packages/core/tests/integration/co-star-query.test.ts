import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { DbPool } from '../../src/db.js'
import { coStarForRepo, coStarForUser, saveStargazerSamples } from '../../src/co-star.js'
import { ensureUser } from '../../src/users.js'
import { createTestPool, dropTestDatabase, hasTestDatabase, truncateAll } from './setup.js'

async function seedStargazers(pool: DbPool, repos: Record<string, string[]>): Promise<void> {
  for (const [repo, logins] of Object.entries(repos)) {
    await saveStargazerSamples(
      pool,
      repo,
      logins.map((login) => ({ login, starredAt: null })),
    )
  }
}

describe.skipIf(!hasTestDatabase)('co-star 交集查询与缓存', () => {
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

  it('按共享数降序返回，minShared 与 limit 生效，samplePairs 取两仓样本较小者', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const shared = Array.from({ length: 25 }, (_, i) => `u-${i}`)
    await seedStargazers(pool, {
      'acme/x': [...shared, 'x-only'],
      'acme/a': [...shared, 'a-only'],
      'acme/b': shared.slice(0, 5),
    })

    const all = await coStarForRepo(pool, 'acme/x', { minShared: 0 })
    expect(all.map((row) => row.repoFullName)).toEqual(['acme/a', 'acme/b'])
    expect(all[0]?.sharedCount).toBe(25)
    expect(all[1]?.sharedCount).toBe(5)
    expect(all[0]?.samplePairs).toBe(26)
    expect(all[1]?.samplePairs).toBe(5)

    const filtered = await coStarForRepo(pool, 'acme/x')
    expect(filtered.map((row) => row.repoFullName)).toEqual(['acme/a'])

    const limited = await coStarForRepo(pool, 'acme/x', { minShared: 0, limit: 1 })
    expect(limited).toHaveLength(1)
    expect(limited[0]?.repoFullName).toBe('acme/a')
  })

  it('24 小时内二次调用走缓存，computed_at 不变', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const shared = Array.from({ length: 21 }, (_, i) => `u-${i}`)
    await seedStargazers(pool, { 'acme/x': shared, 'acme/a': shared })

    const first = await coStarForRepo(pool, 'acme/x')
    expect(first).toHaveLength(1)
    const before = await pool.query<{ computed_at: Date }>(
      `SELECT computed_at FROM co_star_cache WHERE repo_a = 'acme/a' AND repo_b = 'acme/x'`,
    )
    expect(before.rowCount).toBe(1)

    const second = await coStarForRepo(pool, 'acme/x')
    expect(second).toEqual(first)
    const after = await pool.query<{ computed_at: Date }>(
      `SELECT computed_at FROM co_star_cache WHERE repo_a = 'acme/a' AND repo_b = 'acme/x'`,
    )
    expect(after.rows[0]?.computed_at.toISOString()).toBe(before.rows[0]?.computed_at.toISOString())
  })

  it('ttl 过期后重算并刷新 computed_at', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const shared = Array.from({ length: 21 }, (_, i) => `u-${i}`)
    await seedStargazers(pool, { 'acme/x': shared, 'acme/a': shared })

    await coStarForRepo(pool, 'acme/x')
    await pool.query(`UPDATE co_star_cache SET computed_at = now() - INTERVAL '25 hours'`)

    const rows = await coStarForRepo(pool, 'acme/x')
    expect(rows).toHaveLength(1)
    const { rows: cached } = await pool.query<{ fresh: boolean }>(
      `SELECT computed_at > now() - INTERVAL '1 hour' AS fresh FROM co_star_cache`,
    )
    expect(cached[0]?.fresh).toBe(true)
  })

  it('(b,a) 与 (a,b) 归一为同一缓存行，反向查询复用缓存', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const shared = Array.from({ length: 22 }, (_, i) => `u-${i}`)
    await seedStargazers(pool, { 'acme/a': shared, 'acme/b': shared })

    await coStarForRepo(pool, 'acme/b')
    const { rows } = await pool.query<{ repo_a: string; repo_b: string }>(
      `SELECT repo_a, repo_b FROM co_star_cache`,
    )
    expect(rows).toEqual([{ repo_a: 'acme/a', repo_b: 'acme/b' }])

    const reversed = await coStarForRepo(pool, 'acme/a')
    expect(reversed.map((row) => row.repoFullName)).toEqual(['acme/b'])
    const { rows: stillOne } = await pool.query(`SELECT 1 FROM co_star_cache`)
    expect(stillOne).toHaveLength(1)
  })

  it('coStarForUser 只返回达到阈值的候选，并给出共同 star 者数与样本对', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const userId = await ensureUser(pool, {
      login: 'tester',
      githubId: 77,
      displayName: 'Tester',
      avatarUrl: null,
    })
    const mine = Array.from({ length: 30 }, (_, i) => `m-${i}`)
    await pool.query(
      `INSERT INTO user_stars (user_id, repo_full_name) VALUES ($1, 'me/one'), ($1, 'me/two')`,
      [userId],
    )
    await seedStargazers(pool, {
      'me/one': mine.slice(0, 20),
      'me/two': mine.slice(10, 30),
      'acme/hit': mine.slice(0, 25),
      'acme/miss': mine.slice(0, 3),
      'acme/other': ['stranger-1', 'stranger-2'],
    })

    const result = await coStarForUser(pool, userId, ['acme/hit', 'acme/miss', 'acme/other'])
    expect([...result.keys()]).toEqual(['acme/hit'])
    expect(result.get('acme/hit')).toEqual({ sharedCount: 25, matchedRepos: 2, samplePairs: 25 })

    const loose = await coStarForUser(pool, userId, ['acme/hit', 'acme/miss'], { minShared: 1 })
    expect([...loose.keys()]).toEqual(['acme/hit', 'acme/miss'])
    expect(loose.get('acme/miss')).toEqual({ sharedCount: 3, matchedRepos: 1, samplePairs: 3 })
  })

  it('用户未 star 任何仓库或候选为空时返回空 Map', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const userId = await ensureUser(pool, {
      login: 'empty',
      githubId: 78,
      displayName: 'Empty',
      avatarUrl: null,
    })
    await seedStargazers(pool, { 'acme/hit': ['u-1'] })
    expect(await coStarForUser(pool, userId, ['acme/hit'], { minShared: 0 })).toEqual(new Map())
    expect(await coStarForUser(pool, userId, [])).toEqual(new Map())
  })
})
