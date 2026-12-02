import type { DbPool } from './db.js'
import { GitHubApiError, fetchRateLimitRemaining, fetchStargazers } from './github.js'

export const COSTAR_BUDGET_KEY = 'costar.budget'
export const COSTAR_FETCHED_KEY = 'costar.samples.fetched'

export function computeDailyBudget(quotaRemaining: number, ratio = 0.25): number {
  if (!Number.isFinite(quotaRemaining)) return 0
  if (!Number.isFinite(ratio)) return 0
  return Math.max(0, Math.floor(quotaRemaining * ratio))
}

export function trackBudget(
  counters: { used: number; date: string },
  requests: number,
  today: string,
  budget: number,
): { used: number; date: string; allowed: boolean } {
  const used = counters.date === today ? counters.used : 0
  if (used + requests > budget) return { used, date: today, allowed: false }
  return { used: used + requests, date: today, allowed: true }
}

export const COSTAR_FALLBACK_QUOTA = 200

export interface StargazerSample {
  login: string
  starredAt: string | null
}

export interface CostarBudget {
  date: string
  used: number
}

export function starSampleLimit(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.RADAR_CO_STAR_SAMPLE)
  if (!Number.isFinite(raw) || raw <= 0) return 500
  return Math.min(3000, Math.floor(raw))
}

export function starSamplePages(sampleLimit: number): number {
  const limit = Number.isFinite(sampleLimit) ? Math.max(0, Math.floor(sampleLimit)) : 0
  return Math.ceil(limit / 100)
}

export function costarBudgetRatio(env: NodeJS.ProcessEnv = process.env): number {
  const raw = Number(env.RADAR_CO_STAR_BUDGET_RATIO)
  if (!Number.isFinite(raw) || raw <= 0) return 0.25
  return Math.min(1, raw)
}

export function todayKey(now: Date = new Date()): string {
  // WHY UTC 零点与 GitHub 配额窗口不齐，日切后窗口重叠段会多算额度（偏乐观），此处接受该近似
  return now.toISOString().slice(0, 10)
}

export async function loadCostarBudget(pool: DbPool): Promise<CostarBudget> {
  const { rows } = await pool.query<{ value: Partial<CostarBudget> }>(
    `SELECT value FROM app_settings WHERE key = $1`,
    [COSTAR_BUDGET_KEY],
  )
  const value = rows[0]?.value
  const used = Number(value?.used ?? 0)
  return {
    date: typeof value?.date === 'string' ? value.date : '',
    used: Number.isFinite(used) && used > 0 ? Math.floor(used) : 0,
  }
}

export async function admitStargazerPages(
  pool: DbPool,
  input: { pages: number; budget: number; today?: string },
): Promise<{ allowed: boolean; counters: CostarBudget; budget: number }> {
  const today = input.today ?? todayKey()
  const pages = Math.max(0, Math.floor(input.pages))
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    await client.query(
      `INSERT INTO app_settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING`,
      [COSTAR_BUDGET_KEY, JSON.stringify({ date: today, used: 0 })],
    )
    const { rows } = await client.query<{ value: Partial<CostarBudget> }>(
      `SELECT value FROM app_settings WHERE key = $1 FOR UPDATE`,
      [COSTAR_BUDGET_KEY],
    )
    const raw = rows[0]?.value
    const stored = Number(raw?.used ?? 0)
    const counters = {
      date: typeof raw?.date === 'string' ? raw.date : '',
      used: Number.isFinite(stored) && stored > 0 ? Math.floor(stored) : 0,
    }
    const next = trackBudget(counters, pages, today, Math.max(0, input.budget))
    if (next.allowed) {
      await client.query(
        `INSERT INTO app_settings (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [COSTAR_BUDGET_KEY, JSON.stringify({ date: next.date, used: next.used })],
      )
    }
    await client.query('COMMIT')
    return {
      allowed: next.allowed,
      counters: { date: next.date, used: next.used },
      budget: Math.max(0, input.budget),
    }
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined)
    throw error
  } finally {
    client.release()
  }
}

export async function settleStargazerPages(
  pool: DbPool,
  input: { unusedPages: number; today?: string },
): Promise<void> {
  const unused = Math.max(0, Math.floor(input.unusedPages))
  if (unused === 0) return
  await pool.query(
    `UPDATE app_settings
     SET value = jsonb_set(
           value,
           '{used}',
           to_jsonb(GREATEST(0, COALESCE((value->>'used')::int, 0) - $2::int))
         ),
         updated_at = now()
     WHERE key = $1 AND value->>'date' = $3`,
    [COSTAR_BUDGET_KEY, unused, input.today ?? todayKey()],
  )
}

export async function markStarSampleUnavailable(pool: DbPool, fullName: string): Promise<void> {
  await recordStarSampleFetch(pool, fullName)
}

export async function recordStarSampleFetch(
  pool: DbPool,
  fullName: string,
  at: Date = new Date(),
): Promise<void> {
  const repo = fullName.trim()
  if (!repo) return
  await pool.query(
    `INSERT INTO app_settings AS s (key, value) VALUES ($1, jsonb_build_object($2::text, $3::text))
     ON CONFLICT (key) DO UPDATE
     SET value = (
           SELECT jsonb_object_agg(trimmed.k, to_jsonb(trimmed.v))
           FROM (
             SELECT e.k, e.v
             FROM jsonb_each_text(s.value || EXCLUDED.value) AS e(k, v)
             ORDER BY e.v::timestamptz DESC
             LIMIT 2000
           ) AS trimmed
         ),
         updated_at = now()`,
    [COSTAR_FETCHED_KEY, repo, at.toISOString()],
  )
}

export async function loadStarSampleFetches(pool: DbPool): Promise<Record<string, string>> {
  const { rows } = await pool.query<{ value: Record<string, string> }>(
    `SELECT value FROM app_settings WHERE key = $1`,
    [COSTAR_FETCHED_KEY],
  )
  const value = rows[0]?.value
  return value && typeof value === 'object' ? value : {}
}

export async function saveStargazerSamples(
  pool: DbPool,
  fullName: string,
  samples: StargazerSample[],
): Promise<void> {
  const repo = fullName.trim()
  if (!repo || samples.length === 0) return
  const byLogin = new Map<string, string | null>()
  for (const sample of samples) {
    const login = sample.login.trim()
    if (!login || byLogin.has(login)) continue
    byLogin.set(login, sample.starredAt)
  }
  const logins = [...byLogin.keys()]
  if (logins.length === 0) return
  const starredAt = logins.map((login) => byLogin.get(login) ?? null)
  await pool.query(
    `INSERT INTO repo_stargazers (repo_full_name, stargazer_login, starred_at)
     SELECT $1, t.login, t.starred_at
     FROM unnest($2::text[], $3::timestamptz[]) AS t(login, starred_at)
     ON CONFLICT (repo_full_name, stargazer_login) DO NOTHING`,
    [repo, logins, starredAt],
  )
}

export interface StarSampleTarget {
  fullName: string
  ownerUserId: number | null
}

export async function listReposNeedingSamples(
  pool: DbPool,
  opts: { limit?: number; staleDays?: number } = {},
): Promise<StarSampleTarget[]> {
  const limit = Math.max(1, Math.min(200, Math.trunc(opts.limit ?? 50)))
  const staleDays = Math.max(0, Math.trunc(opts.staleDays ?? 14))
  const { rows } = await pool.query<{ full_name: string; owner_user_id: string | null }>(
    `WITH exposure AS (
       SELECT i.repo_full_name AS full_name,
              NULL::bigint AS owner_user_id,
              max(i.last_seen_at) AS order_at
       FROM feed_impressions i
       WHERE i.last_seen_at >= now() - INTERVAL '7 days'
       GROUP BY i.repo_full_name
     ),
     projects AS (
       SELECT DISTINCT ON (p.repo_full_name)
              p.repo_full_name AS full_name,
              p.user_id AS owner_user_id,
              p.last_pushed_at AS order_at
       FROM user_projects p
       WHERE p.active
       ORDER BY p.repo_full_name, p.last_pushed_at DESC NULLS LAST, p.user_id
     ),
     candidates AS (
       SELECT full_name, 0 AS priority, owner_user_id, order_at FROM exposure
       UNION ALL
       SELECT full_name, 1 AS priority, owner_user_id, order_at FROM projects
     ),
     merged AS (
       SELECT full_name,
              min(priority) AS priority,
              (array_agg(owner_user_id ORDER BY priority)
                 FILTER (WHERE owner_user_id IS NOT NULL))[1] AS owner_user_id,
              (array_agg(order_at ORDER BY priority))[1] AS order_at
       FROM candidates
       GROUP BY full_name
     ),
     sampled AS (
       SELECT repo_full_name, max(starred_at) AS last_starred_at
       FROM repo_stargazers
       GROUP BY repo_full_name
     ),
     fetched AS (
       SELECT e.key AS repo_full_name, e.value::timestamptz AS fetched_at
       FROM app_settings s, jsonb_each_text(s.value) AS e(key, value)
       WHERE s.key = $3
     )
     SELECT m.full_name, m.owner_user_id
     FROM merged m
     LEFT JOIN sampled s ON s.repo_full_name = m.full_name
     LEFT JOIN fetched f ON f.repo_full_name = m.full_name
     WHERE GREATEST(COALESCE(s.last_starred_at, 'epoch'), COALESCE(f.fetched_at, 'epoch'))
             < now() - ($2::int * INTERVAL '1 day')
     ORDER BY m.priority, m.order_at DESC NULLS LAST, m.full_name
     LIMIT $1`,
    [limit, staleDays, COSTAR_FETCHED_KEY],
  )
  return rows.map((row) => ({
    fullName: row.full_name,
    ownerUserId: row.owner_user_id === null ? null : Number(row.owner_user_id),
  }))
}

export interface StarSampleOutcome {
  repoFullName: string
  saved: number
  pages: number
  status: 'ok' | 'empty' | 'not-found' | 'deferred'
}

export async function sampleStargazers(
  pool: DbPool,
  input: { fullName: string; token: string | null; sampleLimit?: number; today?: string },
): Promise<StarSampleOutcome> {
  const repoFullName = input.fullName.trim()
  if (!repoFullName) throw new Error('缺少仓库名')
  const sampleLimit = input.sampleLimit ?? starSampleLimit()
  const pages = starSamplePages(sampleLimit)
  const today = input.today ?? todayKey()

  const remaining = await fetchRateLimitRemaining(input.token)
  // WHY /rate_limit 不可得时按 200 次请求的保守额度估算，避免用 sampleLimit 乐观放大当日预算
  const quota = remaining ?? Math.min(sampleLimit, COSTAR_FALLBACK_QUOTA)
  const budget = computeDailyBudget(quota, costarBudgetRatio())
  const admission = await admitStargazerPages(pool, { pages, budget, today })
  if (!admission.allowed) return { repoFullName, saved: 0, pages: 0, status: 'deferred' }

  let samples: StargazerSample[]
  try {
    samples = await fetchStargazers(input.token, repoFullName, sampleLimit)
  } catch (error) {
    await settleStargazerPages(pool, { unusedPages: pages, today })
    if (error instanceof GitHubApiError && error.status === 404) {
      await markStarSampleUnavailable(pool, repoFullName)
      return { repoFullName, saved: 0, pages: 0, status: 'not-found' }
    }
    throw error
  }

  const usedPages = samples.length === 0 ? 0 : Math.ceil(samples.length / 100)
  await settleStargazerPages(pool, { unusedPages: Math.max(0, pages - usedPages), today })

  if (samples.length === 0) {
    await markStarSampleUnavailable(pool, repoFullName)
    return { repoFullName, saved: 0, pages: usedPages, status: 'empty' }
  }

  await saveStargazerSamples(pool, repoFullName, samples)
  await recordStarSampleFetch(pool, repoFullName)
  return { repoFullName, saved: samples.length, pages: usedPages, status: 'ok' }
}
