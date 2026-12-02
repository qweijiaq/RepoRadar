import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { DbPool } from '../../src/db.js'
import { findCoDependencyMatches, findFrequentPoolDeps, saveManifest } from '../../src/deps-index.js'
import { createTestPool, dropTestDatabase, hasTestDatabase, truncateAll } from './setup.js'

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
})
