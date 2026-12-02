import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { DbPool } from '../../src/db.js'
import { ensureUser, findUserByLogin, SYSTEM_LOGIN } from '../../src/users.js'
import { createTestPool, dropTestDatabase, hasTestDatabase, truncateAll } from './setup.js'

describe.skipIf(!hasTestDatabase)('users integration', () => {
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

  it('ensureUser 拒绝保留名 radar-system，既不收养 seed 系统行也不新插一行', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const impersonate = {
      login: SYSTEM_LOGIN,
      displayName: 'Real GitHub User',
      avatarUrl: 'https://avatars.example/real.png',
      githubId: 123456,
      email: 'real@example.com',
    }

    await expect(ensureUser(pool, impersonate)).rejects.toThrow(/保留/)
    expect(await findUserByLogin(pool, SYSTEM_LOGIN)).toBeNull()

    // 模拟迁移 0030 的 seed：系统行只有 login，其余字段为空。
    await pool.query(`INSERT INTO users (login) VALUES ($1)`, [SYSTEM_LOGIN])
    const seeded = await pool.query<{
      id: string
      github_id: string | null
      name: string | null
      email: string | null
      avatar_url: string | null
    }>(`SELECT id, github_id, name, email, avatar_url FROM users WHERE login = $1`, [SYSTEM_LOGIN])
    const seedRow = seeded.rows[0]
    expect(seedRow).toBeDefined()

    await expect(ensureUser(pool, impersonate)).rejects.toThrow(/保留/)

    const after = await pool.query<{
      id: string
      github_id: string | null
      name: string | null
      email: string | null
      avatar_url: string | null
    }>(`SELECT id, github_id, name, email, avatar_url FROM users WHERE login = $1`, [SYSTEM_LOGIN])
    expect(after.rows).toHaveLength(1)
    expect(after.rows[0]).toEqual(seedRow)
  })
})
