import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { DbPool } from '../../src/db.js'
import { upsertRepo } from '../../src/db.js'
import {
  findCoDependencyMatches,
  findFrequentPoolDeps,
  listReposNeedingManifestIndex,
  saveManifest,
} from '../../src/deps-index.js'
import { ensureUser } from '../../src/users.js'
import { createTestPool, dropTestDatabase, hasTestDatabase, repoInput, truncateAll } from './setup.js'

describe.skipIf(!hasTestDatabase)('deps index integration', () => {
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

  it('saveManifest 按仓库 upsert，重复写入覆盖依赖与状态', async () => {
    if (!pool) throw new Error('pool 未初始化')
    await saveManifest(pool, 'acme/a', ['npm:react'], 'h1')
    await saveManifest(pool, 'acme/a', ['npm:zod'], 'h2', 'failed')

    const { rows } = await pool.query<{ content_hash: string; deps: string[]; status: string }>(
      `SELECT content_hash, deps, status FROM repo_manifests WHERE repo_full_name = $1`,
      ['acme/a'],
    )
    expect(rows).toEqual([{ content_hash: 'h2', deps: ['npm:zod'], status: 'failed' }])
  })

  it('findCoDependencyMatches 按重合数降序并过滤低重合', async () => {
    if (!pool) throw new Error('pool 未初始化')
    await saveManifest(pool, 'acme/a', ['npm:react', 'npm:zod', 'npm:next'], 'h1')
    await saveManifest(pool, 'acme/b', ['npm:react', 'npm:zod'], 'h2')
    await saveManifest(pool, 'acme/c', ['npm:react'], 'h3')
    const rows = await findCoDependencyMatches(pool, ['npm:react', 'npm:zod', 'npm:next'], { minOverlap: 2 })
    expect(rows.map((r) => r.repoFullName)).toEqual(['acme/a', 'acme/b'])
    expect(rows[0]?.overlap).toBe(3)
    expect(rows[1]?.shared.sort()).toEqual(['npm:react', 'npm:zod'])
  })

  it('findFrequentPoolDeps 统计出现次数', async () => {
    if (!pool) throw new Error('pool 未初始化')
    await saveManifest(pool, 'acme/a', ['npm:react', 'npm:zod', 'npm:next'], 'h1')
    await saveManifest(pool, 'acme/b', ['npm:react', 'npm:zod'], 'h2')
    await saveManifest(pool, 'acme/c', ['npm:react'], 'h3')
    const rows = await findFrequentPoolDeps(pool, { minCount: 2 })
    expect(rows[0]).toMatchObject({ dep: 'npm:react', repoCount: 3 })
  })

  it('非 ok 状态的 manifest 不参与重合与频次统计', async () => {
    if (!pool) throw new Error('pool 未初始化')
    await saveManifest(pool, 'acme/a', ['npm:react'], 'h1')
    await saveManifest(pool, 'acme/b', ['npm:react'], 'h2', 'no-manifest')
    await saveManifest(pool, 'acme/c', ['npm:react'], 'h3', 'failed')

    expect(await findCoDependencyMatches(pool, ['npm:react'], { minOverlap: 1 })).toEqual([
      { repoFullName: 'acme/a', overlap: 1, shared: ['npm:react'] },
    ])
    expect(await findFrequentPoolDeps(pool, { minCount: 1 })).toEqual([
      { dep: 'npm:react', repoCount: 1 },
    ])
  })

  it('空 seed 返回空数组', async () => {
    if (!pool) throw new Error('pool 未初始化')
    await saveManifest(pool, 'acme/a', ['npm:react'], 'h1')
    expect(await findCoDependencyMatches(pool, [], { minOverlap: 1 })).toEqual([])
  })

  it('limit 截断只保留最高重合的仓库', async () => {
    if (!pool) throw new Error('pool 未初始化')
    await saveManifest(pool, 'acme/a', ['npm:react', 'npm:zod', 'npm:next'], 'h1')
    await saveManifest(pool, 'acme/b', ['npm:react', 'npm:zod'], 'h2')
    await saveManifest(pool, 'acme/c', ['npm:react'], 'h3')
    const rows = await findCoDependencyMatches(pool, ['npm:react', 'npm:zod', 'npm:next'], {
      minOverlap: 1,
      limit: 1,
    })
    expect(rows.map((row) => ({ ...row, shared: [...row.shared].sort() }))).toEqual([
      {
        repoFullName: 'acme/a',
        overlap: 3,
        shared: ['npm:next', 'npm:react', 'npm:zod'],
      },
    ])
  })

  it('并列重合时按 repo_full_name 升序', async () => {
    if (!pool) throw new Error('pool 未初始化')
    await saveManifest(pool, 'acme/c', ['npm:react', 'npm:zod'], 'h1')
    await saveManifest(pool, 'acme/a', ['npm:react', 'npm:zod'], 'h2')
    await saveManifest(pool, 'acme/b', ['npm:react', 'npm:zod'], 'h3')
    const rows = await findCoDependencyMatches(pool, ['npm:react', 'npm:zod'], { minOverlap: 1 })
    expect(rows.map((row) => row.repoFullName)).toEqual(['acme/a', 'acme/b', 'acme/c'])
  })

  it('deps 为空的仓库不参与重合与频次统计', async () => {
    if (!pool) throw new Error('pool 未初始化')
    await saveManifest(pool, 'acme/empty', [], 'h1')
    await saveManifest(pool, 'acme/a', ['npm:react'], 'h2')
    expect(await findCoDependencyMatches(pool, ['npm:react'], { minOverlap: 1 })).toEqual([
      { repoFullName: 'acme/a', overlap: 1, shared: ['npm:react'] },
    ])
    expect(await findFrequentPoolDeps(pool, { minCount: 1 })).toEqual([
      { dep: 'npm:react', repoCount: 1 },
    ])
  })

  describe('listReposNeedingManifestIndex', () => {
    async function enrich(fullName: string): Promise<void> {
      if (!pool) throw new Error('pool 未初始化')
      await pool.query(`UPDATE repos SET enriched_at = now() WHERE full_name = $1`, [fullName])
    }

    async function addProject(
      fullName: string,
      options: { active?: boolean; lastPushedAt?: string | null } = {},
    ): Promise<number> {
      if (!pool) throw new Error('pool 未初始化')
      const userId = await ensureUser(pool, {
        login: `owner-${fullName.replace(/[^a-z0-9]/gi, '-').toLowerCase()}`,
        displayName: null,
        avatarUrl: null,
        githubId: null,
      })
      await pool.query(
        `INSERT INTO user_projects (user_id, repo_full_name, source, active, last_pushed_at)
         VALUES ($1, $2, 'owned', $3, $4)`,
        [userId, fullName, options.active ?? true, options.lastPushedAt ?? null],
      )
      return userId
    }

    it('用户项目不在 repos 表时仍被选中，并带出所属用户', async () => {
      if (!pool) throw new Error('pool 未初始化')
      const ownerId = await addProject('Me/Private-App')
      expect(await listReposNeedingManifestIndex(pool, 20)).toEqual([
        { fullName: 'Me/Private-App', ownerUserId: ownerId },
      ])
    })

    it('池内仓库仅取已富化且清单缺失或超过 14 天', async () => {
      if (!pool) throw new Error('pool 未初始化')
      await upsertRepo(pool, repoInput({ fullName: 'acme/fresh', stars: 900 }))
      await enrich('acme/fresh')
      await saveManifest(pool, 'acme/fresh', ['npm:react'], 'h-fresh')

      await upsertRepo(pool, repoInput({ fullName: 'acme/stale', stars: 500 }))
      await enrich('acme/stale')
      await saveManifest(pool, 'acme/stale', ['npm:react'], 'h-stale')
      await pool.query(
        `UPDATE repo_manifests SET fetched_at = now() - INTERVAL '20 days' WHERE repo_full_name = 'acme/stale'`,
      )

      await upsertRepo(pool, repoInput({ fullName: 'acme/cold', stars: 100 }))
      await upsertRepo(pool, repoInput({ fullName: 'acme/missing', stars: 300 }))
      await enrich('acme/missing')

      expect(await listReposNeedingManifestIndex(pool, 20)).toEqual([
        { fullName: 'acme/stale', ownerUserId: null },
        { fullName: 'acme/missing', ownerUserId: null },
      ])
    })

    it('用户项目优先于池内仓库，且与池内同名仓库去重', async () => {
      if (!pool) throw new Error('pool 未初始化')
      await upsertRepo(pool, repoInput({ fullName: 'acme/hot', stars: 9999 }))
      await enrich('acme/hot')
      const smallOwner = await addProject('me/small')
      const hotOwner = await addProject('acme/hot')

      expect(await listReposNeedingManifestIndex(pool, 20)).toEqual([
        { fullName: 'acme/hot', ownerUserId: hotOwner },
        { fullName: 'me/small', ownerUserId: smallOwner },
      ])
    })

    it('用户项目按最近推送排序，池内仓库按 stars 排序', async () => {
      if (!pool) throw new Error('pool 未初始化')
      await upsertRepo(pool, repoInput({ fullName: 'acme/low', stars: 10 }))
      await enrich('acme/low')
      await upsertRepo(pool, repoInput({ fullName: 'acme/high', stars: 5000 }))
      await enrich('acme/high')

      await addProject('me/old', { lastPushedAt: '2025-01-01T00:00:00Z' })
      await addProject('me/none')
      await addProject('me/new', { lastPushedAt: '2026-11-01T00:00:00Z' })

      expect((await listReposNeedingManifestIndex(pool, 20)).map((row) => row.fullName)).toEqual([
        'me/new',
        'me/old',
        'me/none',
        'acme/high',
        'acme/low',
      ])
    })

    it('inactive 用户项目不入队，limit 截断生效', async () => {
      if (!pool) throw new Error('pool 未初始化')
      await addProject('me/old', { active: false })
      await addProject('me/a')
      await addProject('me/b')
      await addProject('me/c')
      expect(await listReposNeedingManifestIndex(pool, 2)).toHaveLength(2)
      expect((await listReposNeedingManifestIndex(pool, 20)).map((row) => row.fullName)).toEqual([
        'me/a',
        'me/b',
        'me/c',
      ])
    })

    it('已有最新清单的用户项目不重复入队', async () => {
      if (!pool) throw new Error('pool 未初始化')
      await addProject('me/synced')
      await saveManifest(pool, 'me/synced', ['npm:react'], 'h1')
      expect(await listReposNeedingManifestIndex(pool, 20)).toEqual([])
    })

    it('failed 清单在 14 天内不重试，超过 14 天后重新入队', async () => {
      if (!pool) throw new Error('pool 未初始化')
      await addProject('me/broken')
      await saveManifest(pool, 'me/broken', [], '', 'failed')
      expect(await listReposNeedingManifestIndex(pool, 20)).toEqual([])

      await pool.query(
        `UPDATE repo_manifests SET fetched_at = now() - INTERVAL '15 days' WHERE repo_full_name = 'me/broken'`,
      )
      expect((await listReposNeedingManifestIndex(pool, 20)).map((row) => row.fullName)).toEqual([
        'me/broken',
      ])

      await saveManifest(pool, 'me/broken', [], '', 'failed')
      expect(await listReposNeedingManifestIndex(pool, 20)).toEqual([])
    })
  })
})
