import { describe, expect, it, vi } from 'vitest'
import {
  GITHUB_AUTH_PAUSED_KEY,
  clearGitHubAuthPause,
  isGitHubAuthPaused,
  loadGitHubAuthPausedUntil,
  pauseGitHubAuth,
} from '../../src/github-auth.js'
import type { DbPool } from '../../src/db.js'

/** 极简内存版 app_settings，只实现 github-auth 模块用到的 upsert/select/delete。 */
function memoryPool() {
  const store = new Map<string, unknown>()
  const query = vi.fn(async (sql: string, values: unknown[] = []) => {
    const text = sql.trim().toLowerCase()
    if (text.startsWith('insert into app_settings')) {
      const [key, value] = values as [string, string]
      store.set(key, JSON.parse(value))
      return { rows: [], rowCount: 1 }
    }
    if (text.startsWith('select value')) {
      const [key] = values as [string]
      const value = store.get(key)
      if (!value) return { rows: [{ until: null }], rowCount: 0 }
      return { rows: [{ until: (value as { until?: string }).until ?? null }], rowCount: 1 }
    }
    if (text.startsWith('delete from app_settings')) {
      const [key] = values as [string]
      store.delete(key)
      return { rows: [], rowCount: 1 }
    }
    throw new Error(`unexpected sql: ${sql}`)
  })
  return { pool: { query } as unknown as DbPool, query }
}

describe('github auth circuit breaker', () => {
  it('not paused by default', async () => {
    const { pool } = memoryPool()
    expect(await isGitHubAuthPaused(pool)).toBe(false)
    expect(await loadGitHubAuthPausedUntil(pool)).toBeNull()
  })

  it('pause sets a future window and blocks', async () => {
    const { pool } = memoryPool()
    await pauseGitHubAuth(pool, 'GitHub API 401: Bad credentials')
    expect(await isGitHubAuthPaused(pool)).toBe(true)
    const until = await loadGitHubAuthPausedUntil(pool)
    expect(until).not.toBeNull()
    expect(until!.getTime()).toBeGreaterThan(Date.now())
  })

  it('an expired window no longer blocks', async () => {
    const { pool } = memoryPool()
    await pauseGitHubAuth(pool, 'expired')
    const until = await loadGitHubAuthPausedUntil(pool)
    // 模拟时间流逝：窗口已过
    expect(await isGitHubAuthPaused(pool, new Date(until!.getTime() + 1000))).toBe(false)
  })

  it('clear removes the breaker (e.g. token re-issued)', async () => {
    const { pool } = memoryPool()
    await pauseGitHubAuth(pool, 'x')
    await clearGitHubAuthPause(pool)
    expect(await isGitHubAuthPaused(pool)).toBe(false)
  })

  it('uses a dedicated settings key', () => {
    expect(GITHUB_AUTH_PAUSED_KEY).toBe('github.authPausedUntil')
  })
})
