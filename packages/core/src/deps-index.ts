import type { DbPool } from './db.js'
import { parseDependencySpecs, type DependencySpec } from './dependencies.js'
import { listFeedDismissals } from './feed-dismissals.js'
import { getPool } from './pool.js'
import { loadSubscriptions } from './subscriptions.js'
import { listUserProjects } from './user-projects.js'

export function normalizeManifestDeps(files: { name: string; content: string }[]): string[] {
  const out = new Set<string>()
  for (const file of files) {
    let specs: DependencySpec[]
    try {
      specs = parseDependencySpecs(file.name, file.content)
    } catch {
      continue
    }
    for (const spec of specs) {
      if (spec.dev) continue
      out.add(`${spec.ecosystem}:${spec.name}`)
    }
  }
  return [...out].sort()
}

export async function saveManifest(
  pool: DbPool,
  fullName: string,
  deps: string[],
  contentHash: string,
  status: 'ok' | 'no-manifest' | 'failed' = 'ok',
): Promise<void> {
  await pool.query(
    `INSERT INTO repo_manifests (repo_full_name, content_hash, deps, status, fetched_at)
     VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (repo_full_name) DO UPDATE
       SET content_hash = EXCLUDED.content_hash, deps = EXCLUDED.deps,
           status = EXCLUDED.status, fetched_at = now()`,
    [fullName, contentHash, deps, status],
  )
}

export async function findCoDependencyMatches(
  pool: DbPool,
  seedDeps: string[],
  opts: { minOverlap?: number; limit?: number } = {},
): Promise<{ repoFullName: string; overlap: number; shared: string[] }[]> {
  const minOverlap = opts.minOverlap ?? 3
  const limit = Math.max(1, Math.min(500, opts.limit ?? 20))
  const { rows } = await pool.query<{ repo_full_name: string; overlap: number; shared: string[] }>(
    `SELECT m.repo_full_name,
            cardinality(s.shared) AS overlap,
            s.shared AS shared
     FROM repo_manifests m
     CROSS JOIN LATERAL (
       SELECT ARRAY(SELECT unnest(m.deps) INTERSECT SELECT unnest($1::text[])) AS shared
     ) s
     WHERE m.status = 'ok' AND m.deps && $1::text[]
     ORDER BY overlap DESC, m.repo_full_name
     LIMIT $2`,
    [seedDeps, limit],
  )
  return rows
    .filter((row) => Number(row.overlap) >= minOverlap)
    .map((row) => ({
      repoFullName: row.repo_full_name,
      overlap: Number(row.overlap),
      shared: row.shared,
    }))
}

export interface ManifestIndexTarget {
  fullName: string
  ownerUserId: number | null
}

export async function listReposNeedingManifestIndex(
  pool: DbPool,
  limit = 20,
): Promise<ManifestIndexTarget[]> {
  const batch = Math.max(1, Math.min(200, limit))
  const { rows } = await pool.query<{ full_name: string; owner_user_id: string | null }>(
    `WITH user_repos AS (
       SELECT DISTINCT ON (u.repo_full_name)
              u.repo_full_name AS full_name,
              u.user_id AS owner_user_id,
              u.last_pushed_at
       FROM user_projects u
       WHERE u.active
       ORDER BY u.repo_full_name, u.last_pushed_at DESC NULLS LAST, u.user_id
     ),
     merged AS (
       SELECT full_name, 0 AS priority, owner_user_id, last_pushed_at, 0 AS stars
       FROM user_repos
       UNION ALL
       SELECT r.full_name, 1 AS priority, NULL::bigint, NULL::timestamptz, r.stars
       FROM repos r
       WHERE r.enriched_at IS NOT NULL
     ),
     candidates AS (
       SELECT full_name,
              min(priority) AS priority,
              (array_agg(owner_user_id ORDER BY priority, last_pushed_at DESC NULLS LAST))[1]
                AS owner_user_id,
              max(last_pushed_at) AS last_pushed_at,
              max(stars) AS stars
       FROM merged
       GROUP BY full_name
     )
     SELECT c.full_name, c.owner_user_id
     FROM candidates c
     LEFT JOIN repo_manifests m ON m.repo_full_name = c.full_name
     WHERE m.repo_full_name IS NULL OR m.fetched_at < now() - INTERVAL '14 days'
     ORDER BY c.priority, c.last_pushed_at DESC NULLS LAST, c.stars DESC, c.full_name
     LIMIT $1`,
    [batch],
  )
  return rows.map((row) => ({
    fullName: row.full_name,
    ownerUserId: row.owner_user_id === null ? null : Number(row.owner_user_id),
  }))
}

export interface DependencyCandidate {
  repoFullName: string
  overlap: number
  shared: string[]
}

export function depsIndexEnabled(): boolean {
  return process.env.RADAR_DEPS_INDEX !== '0'
}

export async function loadDependencySeeds(pool: DbPool, userId: number): Promise<string[]> {
  const { rows } = await pool.query<{ deps: string[] }>(
    `SELECT m.deps
     FROM user_projects p
     JOIN repo_manifests m ON m.repo_full_name = p.repo_full_name
     WHERE p.user_id = $1 AND m.status = 'ok'`,
    [userId],
  )
  const seeds = new Set<string>()
  for (const row of rows) {
    for (const dep of row.deps) seeds.add(dep)
  }
  return [...seeds]
}

export async function loadDependencyCandidates(
  userId: number,
  pool: DbPool = getPool(),
): Promise<DependencyCandidate[]> {
  if (!depsIndexEnabled()) return []
  const projects = await listUserProjects(pool, userId)
  if (projects.length === 0) return []
  const seeds = await loadDependencySeeds(pool, userId)
  if (seeds.length === 0) return []

  const [matches, subscriptions, dismissals] = await Promise.all([
    findCoDependencyMatches(pool, seeds, { minOverlap: 3, limit: 20 }),
    loadSubscriptions(pool, userId),
    listFeedDismissals(pool, userId),
  ])

  const owned = new Set(projects.map((project) => project.repoFullName.toLowerCase()))
  const subscribed = new Set(
    subscriptions.filter((item) => item.kind === 'release').map((item) => item.value.toLowerCase()),
  )
  const dismissed = new Set(
    dismissals.map((item) =>
      item.key.startsWith('gem:') ? item.key.slice(4).toLowerCase() : item.key.toLowerCase(),
    ),
  )

  return matches.filter((match) => {
    const key = match.repoFullName.toLowerCase()
    return !owned.has(key) && !subscribed.has(key) && !dismissed.has(key)
  })
}

export async function findFrequentPoolDeps(
  pool: DbPool,
  opts: { minCount?: number; limit?: number } = {},
): Promise<{ dep: string; repoCount: number }[]> {
  const minCount = Math.max(1, Math.min(1000, opts.minCount ?? 5))
  const limit = Math.max(1, Math.min(500, opts.limit ?? 50))
  const { rows } = await pool.query<{ dep: string; repo_count: number }>(
    `SELECT dep, count(DISTINCT repo_manifests.repo_full_name)::int AS repo_count
     FROM repo_manifests, unnest(deps) AS dep
     WHERE status = 'ok' GROUP BY dep HAVING count(DISTINCT repo_manifests.repo_full_name) >= $1
     ORDER BY repo_count DESC, dep LIMIT $2`,
    [minCount, limit],
  )
  return rows.map((row) => ({ dep: row.dep, repoCount: Number(row.repo_count) }))
}
