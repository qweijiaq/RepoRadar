import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { DbPool } from '../../src/db.js'
import {
  listReposNeedingManifestIndex,
  loadDependencyCandidates,
  loadDependencySeeds,
  saveManifest,
} from '../../src/deps-index.js'
import { ensureUser } from '../../src/users.js'
import { createTestPool, dropTestDatabase, hasTestDatabase, truncateAll } from './setup.js'

describe.skipIf(!hasTestDatabase)('deps index feed candidates', () => {
  let pool: DbPool | undefined
  let userId = 0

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
    delete process.env.RADAR_DEPS_INDEX
    userId = await ensureUser(pool, {
      login: 'deps-feed-user',
      displayName: 'Deps Feed User',
      avatarUrl: null,
      githubId: 9101,
    })
    await pool.query(
      `INSERT INTO user_projects (user_id, repo_full_name, source, active)
       VALUES ($1, 'me/app', 'owned', TRUE)`,
      [userId],
    )
    await saveManifest(
      pool,
      'me/app',
      ['npm:react', 'npm:zod', 'npm:next', 'npm:vitest', 'npm:typescript'],
      'seed',
    )
  })

  it('依赖种子来自用户维护项目的 ok 清单', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const seeds = await loadDependencySeeds(pool, userId)
    expect([...seeds].sort()).toEqual([
      'npm:next',
      'npm:react',
      'npm:typescript',
      'npm:vitest',
      'npm:zod',
    ])
  })

  it('按重合数降序排列，重合数字与相同库数量一致', async () => {
    if (!pool) throw new Error('pool 未初始化')
    await saveManifest(pool, 'acme/a', ['npm:react', 'npm:zod', 'npm:next', 'npm:vitest'], 'h1')
    await saveManifest(pool, 'acme/b', ['npm:react', 'npm:zod', 'npm:next'], 'h2')
    await saveManifest(pool, 'acme/z', ['npm:react', 'npm:zod', 'npm:next'], 'h3')
    await saveManifest(pool, 'acme/c', ['npm:react', 'npm:zod'], 'h4')

    const candidates = await loadDependencyCandidates(userId, pool)
    expect(candidates.map((item) => item.repoFullName)).toEqual(['acme/a', 'acme/b', 'acme/z'])
    expect(candidates.map((item) => item.overlap)).toEqual([4, 3, 3])
    for (const candidate of candidates) {
      expect(candidate.overlap).toBe(candidate.shared.length)
      expect(candidate.shared.every((dep) => dep.startsWith('npm:'))).toBe(true)
    }
    expect([...candidates[0]!.shared].sort()).toEqual([
      'npm:next',
      'npm:react',
      'npm:vitest',
      'npm:zod',
    ])
  })

  it('排除自己维护的项目、已订阅的依赖发布仓库与已 dismiss 的仓库', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const deps = ['npm:react', 'npm:zod', 'npm:next']
    await saveManifest(pool, 'me/app', [...deps, 'npm:vitest', 'npm:typescript'], 'seed2')
    await saveManifest(pool, 'acme/own', deps, 'h1')
    await saveManifest(pool, 'acme/watched', deps, 'h2')
    await saveManifest(pool, 'acme/dismissed', deps, 'h3')
    await saveManifest(pool, 'acme/gem-dismissed', deps, 'h4')
    await saveManifest(pool, 'acme/kept', deps, 'h5')
    await saveManifest(pool, 'acme/failed', deps, 'h6', 'failed')

    await pool.query(
      `INSERT INTO user_projects (user_id, repo_full_name, source, active)
       VALUES ($1, 'acme/own', 'manual', TRUE)`,
      [userId],
    )
    await pool.query(
      `INSERT INTO subscriptions (user_id, kind, value) VALUES ($1, 'release', 'acme/watched')`,
      [userId],
    )
    await pool.query(
      `INSERT INTO feed_dismissals (user_id, item_key, kind, reason)
       VALUES ($1, 'acme/dismissed', 'dependency', 'not-my-stack'),
              ($1, 'gem:acme/gem-dismissed', 'gem', 'already-known')`,
      [userId],
    )

    const candidates = await loadDependencyCandidates(userId, pool)
    expect(candidates.map((item) => item.repoFullName)).toEqual(['acme/kept'])
  })

  it('无维护项目时返回空数组；env 关闭时同样返回空', async () => {
    if (!pool) throw new Error('pool 未初始化')
    await saveManifest(pool, 'acme/a', ['npm:react', 'npm:zod', 'npm:next'], 'h1')
    await pool.query(`DELETE FROM user_projects WHERE user_id = $1`, [userId])
    expect(await loadDependencyCandidates(userId, pool)).toEqual([])

    await pool.query(
      `INSERT INTO user_projects (user_id, repo_full_name, source, active)
       VALUES ($1, 'me/app', 'owned', TRUE)`,
      [userId],
    )
    process.env.RADAR_DEPS_INDEX = '0'
    expect(await loadDependencyCandidates(userId, pool)).toEqual([])
  })

  it('维护项目没有清单数据时不产生候选', async () => {
    if (!pool) throw new Error('pool 未初始化')
    await saveManifest(pool, 'acme/a', ['npm:react', 'npm:zod', 'npm:next'], 'h1')
    await pool.query(`DELETE FROM repo_manifests WHERE repo_full_name = 'me/app'`)
    expect(await loadDependencyCandidates(userId, pool)).toEqual([])
  })

  it('池外维护项目被周期补抓选中，补抓后可产出候选', async () => {
    if (!pool) throw new Error('pool 未初始化')
    await saveManifest(pool, 'acme/a', ['npm:react', 'npm:zod', 'npm:next'], 'h1')
    await pool.query(`DELETE FROM repo_manifests WHERE repo_full_name = 'me/app'`)

    const selected = await listReposNeedingManifestIndex(pool, 20)
    expect(selected).toContainEqual({ fullName: 'me/app', ownerUserId: userId })
    expect(await loadDependencySeeds(pool, userId)).toEqual([])

    await saveManifest(pool, 'me/app', ['npm:react', 'npm:zod', 'npm:next'], 'backfilled')
    expect(await loadDependencySeeds(pool, userId)).toEqual(['npm:react', 'npm:zod', 'npm:next'])
    expect((await loadDependencyCandidates(userId, pool)).map((item) => item.repoFullName)).toEqual(
      ['acme/a'],
    )
  })
})
