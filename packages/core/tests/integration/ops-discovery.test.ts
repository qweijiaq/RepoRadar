import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { saveStargazerSamples } from '../../src/co-star.js'
import { saveManifest } from '../../src/deps-index.js'
import type { DbPool } from '../../src/db.js'
import { loadDiscoveryMetrics } from '../../src/ops.js'
import { createTestPool, dropTestDatabase, hasTestDatabase, truncateAll } from './setup.js'

describe.skipIf(!hasTestDatabase)('ops discovery metrics', () => {
  let pool: DbPool | undefined

  beforeAll(async () => {
    pool = await createTestPool()
  })

  afterAll(async () => {
    await pool?.end()
    await dropTestDatabase()
  })

  beforeEach(async () => {
    if (pool) await truncateAll(pool)
  })

  it('空库时全部为 0，预算日期为 null', async () => {
    if (!pool) throw new Error('pool 未初始化')
    expect(await loadDiscoveryMetrics(pool)).toEqual({
      coStarBudgetDate: null,
      coStarBudgetUsed: 0,
      starSampleRepos: 0,
      manifestsOk: 0,
      manifestsNoManifest: 0,
      manifestsFailed: 0,
    })
  })

  it('读取 co-star 预算日耗、样本覆盖仓库数与清单状态分布', async () => {
    if (!pool) throw new Error('pool 未初始化')
    await pool.query(`INSERT INTO app_settings (key, value) VALUES ('costar.budget', $1)`, [
      JSON.stringify({ date: '2026-12-03', used: 17 }),
    ])
    await saveStargazerSamples(pool, 'acme/a', [
      { login: 'u1', starredAt: '2026-12-01T00:00:00Z' },
      { login: 'u2', starredAt: '2026-12-01T00:00:00Z' },
    ])
    await saveStargazerSamples(pool, 'acme/b', [{ login: 'u1', starredAt: '2026-12-02T00:00:00Z' }])
    await saveManifest(pool, 'acme/a', ['npm:react'], 'h1', 'ok')
    await saveManifest(pool, 'acme/b', [], 'h2', 'no-manifest')
    await saveManifest(pool, 'acme/c', [], 'h3', 'failed')

    const metrics = await loadDiscoveryMetrics(pool)
    expect(metrics.coStarBudgetDate).toBe('2026-12-03')
    expect(metrics.coStarBudgetUsed).toBe(17)
    expect(metrics.starSampleRepos).toBe(2)
    expect(metrics.manifestsOk).toBe(1)
    expect(metrics.manifestsNoManifest).toBe(1)
    expect(metrics.manifestsFailed).toBe(1)
  })
})
