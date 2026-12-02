import type { DbPool } from './db.js'
import { parseDependencySpecs, type DependencySpec } from './dependencies.js'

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
