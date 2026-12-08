import type { DbPool } from './db.js'

export const GITHUB_AUTH_PAUSED_KEY = 'github.authPausedUntil'

/** GitHub token 失效后暂停需要认证的周期任务的时间窗口。 */
const AUTH_PAUSE_MS = 30 * 60 * 1000

/**
 * 记录一次 GitHub 认证失败（401）。在窗口期内，依赖索引、star 采样等
 * 「为将来拼数据」的周期任务应停止入队——否则每隔十分钟就会刷进几十个
 * 注定 401 失败的任务，把 worker 的并发槽位挤满，用户点「生成」后只能干等。
 */
export async function pauseGitHubAuth(pool: DbPool, reason: string): Promise<void> {
  const until = new Date(Date.now() + AUTH_PAUSE_MS).toISOString()
  await pool.query(
    `INSERT INTO app_settings (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    [GITHUB_AUTH_PAUSED_KEY, JSON.stringify({ until, reason: reason.slice(0, 200), at: new Date().toISOString() })],
  )
}

export async function loadGitHubAuthPausedUntil(pool: DbPool): Promise<Date | null> {
  const { rows } = await pool.query<{ until: string | null }>(
    `SELECT value->>'until' AS until FROM app_settings WHERE key = $1`,
    [GITHUB_AUTH_PAUSED_KEY],
  )
  const raw = rows[0]?.until
  if (!raw) return null
  const at = new Date(raw)
  return Number.isNaN(at.getTime()) ? null : at
}

export async function isGitHubAuthPaused(pool: DbPool, now: Date = new Date()): Promise<boolean> {
  const until = await loadGitHubAuthPausedUntil(pool)
  return until !== null && until.getTime() > now.getTime()
}

/** 认证恢复（例如用户重新登录拿到新 token）后主动清掉熔断。 */
export async function clearGitHubAuthPause(pool: DbPool): Promise<void> {
  await pool.query(`DELETE FROM app_settings WHERE key = $1`, [GITHUB_AUTH_PAUSED_KEY])
}
