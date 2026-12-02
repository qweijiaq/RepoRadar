import { afterEach, describe, expect, it } from 'vitest'
import { listAdminUserOverview } from '../../src/admin-users.js'
import { createPool, type DbPool } from '../../src/db.js'

function poolMax(pool: DbPool): number {
  return (pool as unknown as { options: { max: number } }).options.max
}

describe('listAdminUserOverview SQL', () => {
  it('guards jsonb_object_keys behind a jsonb_typeof object check', async () => {
    let sql = ''
    const pool = {
      query: async (text: string) => {
        sql = text
        return { rows: [] }
      },
    } as unknown as DbPool

    await listAdminUserOverview(pool, 10)

    expect(sql).toContain("jsonb_typeof(u.profile->'topicWeights')")
    expect(sql).toMatch(/CASE\s+jsonb_typeof[\s\S]*WHEN 'object' THEN u\.profile->'topicWeights'[\s\S]*ELSE '\{\}'::jsonb/)
    expect(sql).toMatch(/jsonb_object_keys\(\s*CASE/)
  })
})

describe('createPool', () => {
  const original = process.env.PG_POOL_MAX

  afterEach(() => {
    if (original === undefined) delete process.env.PG_POOL_MAX
    else process.env.PG_POOL_MAX = original
  })

  it('defaults the pool max to 10', () => {
    delete process.env.PG_POOL_MAX
    expect(poolMax(createPool('postgres://localhost/repo_radar'))).toBe(10)
  })

  it('honors a numeric PG_POOL_MAX', () => {
    process.env.PG_POOL_MAX = '25'
    expect(poolMax(createPool('postgres://localhost/repo_radar'))).toBe(25)
  })

  it('falls back to 10 for garbage and clamps non-positive values', () => {
    process.env.PG_POOL_MAX = 'abc'
    expect(poolMax(createPool('postgres://localhost/repo_radar'))).toBe(10)
    process.env.PG_POOL_MAX = '-3'
    expect(poolMax(createPool('postgres://localhost/repo_radar'))).toBe(1)
  })

  it('rejects Infinity, clamps 0 to 1 and caps above 50', () => {
    process.env.PG_POOL_MAX = 'Infinity'
    expect(poolMax(createPool('postgres://localhost/repo_radar'))).toBe(10)
    process.env.PG_POOL_MAX = '1e999'
    expect(poolMax(createPool('postgres://localhost/repo_radar'))).toBe(10)
    process.env.PG_POOL_MAX = '0'
    expect(poolMax(createPool('postgres://localhost/repo_radar'))).toBe(1)
    process.env.PG_POOL_MAX = '9999'
    expect(poolMax(createPool('postgres://localhost/repo_radar'))).toBe(50)
  })
})
