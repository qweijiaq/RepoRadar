import { coStarForUser } from './co-star.js'
import { findEnrichedRepos, findEnrichedReposByIds, type DbPool } from './db.js'
import { diversifyRanking } from './diversity.js'
import { listFeedbackSignals, loadFeedback } from './feedback.js'
import {
  buildCoStarBoost,
  buildFeedbackContext,
  COSTAR_MIN_SHARED,
  isCoStarEnabled,
  rankForUser,
} from './personalize.js'
import { loadSubscriptions } from './subscriptions.js'
import type { EnrichedRepoRecord } from './types.js'
import { findUserById } from './users.js'
import { SCORING_VERSION } from './versions.js'

/** 一次预计算保留多少个排名结果，作为「加载更多」的上限。 */
export const FEED_SNAPSHOT_LIMIT = 300

/** 超过这个时间的快照视为过期，页面会回退到实时排名；快照由 worker 周期产出，web 只读。 */
export const FEED_SNAPSHOT_MAX_AGE_MINUTES = 60

/** 快照结构版本；修改 ids 语义或排序输入时需要递增。 */
export const FEED_SNAPSHOT_SCHEMA_VERSION = 4

export function feedSnapshotVersion(coStarEnabled: boolean): string {
  return `${SCORING_VERSION}:snapshot-v${FEED_SNAPSHOT_SCHEMA_VERSION}${coStarEnabled ? ':costar' : ''}`
}

/** 不带 co-star 加成的基线版本。 */
export const FEED_SNAPSHOT_VERSION = feedSnapshotVersion(false)

export interface FeedSnapshotCoStarEvidence {
  sharedCount: number
  matchedRepos: number
}

export interface FeedSnapshot {
  userId: number
  ids: number[]
  poolSize: number
  version: string
  builtAt: string
  coStarEvidence: Map<string, FeedSnapshotCoStarEvidence>
}

interface FeedSnapshotRow {
  user_id: string
  ids: Array<string | number>
  pool_size: number
  version: string
  built_at: Date | string
  costar_evidence: Record<string, { sharedCount?: number; matchedRepos?: number }> | null
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : value
}

function toEvidence(
  raw: FeedSnapshotRow['costar_evidence'],
): Map<string, FeedSnapshotCoStarEvidence> {
  const evidence = new Map<string, FeedSnapshotCoStarEvidence>()
  if (!raw) return evidence
  for (const [fullName, item] of Object.entries(raw)) {
    const sharedCount = Number(item?.sharedCount)
    const matchedRepos = Number(item?.matchedRepos)
    if (!Number.isFinite(sharedCount) || sharedCount <= 0) continue
    evidence.set(fullName, {
      sharedCount,
      matchedRepos: Number.isFinite(matchedRepos) ? matchedRepos : 0,
    })
  }
  return evidence
}

function versionForEnv(env: NodeJS.ProcessEnv): string {
  return feedSnapshotVersion(isCoStarEnabled(env))
}

export async function loadFeedSnapshot(
  pool: DbPool,
  userId: number,
  maxAgeMinutes: number = FEED_SNAPSHOT_MAX_AGE_MINUTES,
  env: NodeJS.ProcessEnv = process.env,
): Promise<FeedSnapshot | null> {
  const { rows } = await pool.query<FeedSnapshotRow>(
    `SELECT user_id, ids, pool_size, version, built_at, costar_evidence
     FROM feed_snapshots
     WHERE user_id = $1
       AND built_at > now() - ($2::int * INTERVAL '1 minute')
       AND version = $3
     LIMIT 1`,
    [userId, Math.max(1, maxAgeMinutes), versionForEnv(env)],
  )
  const row = rows[0]
  if (!row) return null
  return {
    userId: Number(row.user_id),
    ids: row.ids.map((id) => Number(id)),
    poolSize: row.pool_size,
    version: row.version,
    builtAt: toIso(row.built_at),
    coStarEvidence: toEvidence(row.costar_evidence),
  }
}

/** 用户反馈、偏好或订阅变化后，让下一次 feed 重新取实时排名。 */
export async function invalidateFeedSnapshot(pool: DbPool, userId: number): Promise<void> {
  await pool.query(`DELETE FROM feed_snapshots WHERE user_id = $1`, [userId])
}

export async function saveFeedSnapshot(
  pool: DbPool,
  userId: number,
  ids: number[],
  poolSize: number,
  coStarEvidence: Map<string, FeedSnapshotCoStarEvidence> = new Map(),
  version: string = FEED_SNAPSHOT_VERSION,
): Promise<void> {
  const evidence: Record<string, FeedSnapshotCoStarEvidence> = {}
  for (const [fullName, item] of coStarEvidence) evidence[fullName] = item
  await pool.query(
    `INSERT INTO feed_snapshots (user_id, ids, pool_size, version, costar_evidence, built_at)
     VALUES ($1, $2::bigint[], $3, $4, $5::jsonb, now())
     ON CONFLICT (user_id) DO UPDATE SET
       ids = EXCLUDED.ids,
       pool_size = EXCLUDED.pool_size,
       version = EXCLUDED.version,
       costar_evidence = EXCLUDED.costar_evidence,
       built_at = now()`,
    [userId, ids, poolSize, version, JSON.stringify(evidence)],
  )
}

interface CoStarInput {
  coStarBoost: Map<string, number>
  coStarEvidence: Map<string, FeedSnapshotCoStarEvidence>
}

/**
 * co-star 证据只在 env 开启时计算；取集逻辑与 feed 页一致（复用 coStarForUser）。
 */
async function loadSnapshotCoStar(
  pool: DbPool,
  userId: number,
  candidates: string[],
  env: NodeJS.ProcessEnv,
): Promise<CoStarInput> {
  if (!isCoStarEnabled(env) || candidates.length === 0) {
    return { coStarBoost: new Map(), coStarEvidence: new Map() }
  }
  const matches = await coStarForUser(pool, userId, candidates, { minShared: COSTAR_MIN_SHARED })
  const coStarEvidence = new Map<string, FeedSnapshotCoStarEvidence>()
  for (const [fullName, match] of matches) {
    if (match.sharedCount < COSTAR_MIN_SHARED) continue
    coStarEvidence.set(fullName, {
      sharedCount: match.sharedCount,
      matchedRepos: match.matchedRepos,
    })
  }
  return { coStarBoost: buildCoStarBoost(coStarEvidence), coStarEvidence }
}

/**
 * 用和 feed 实时排名相同的数据与公式重算一次主列表，并落库。
 * 没有画像的用户直接跳过。
 */
export async function refreshFeedSnapshot(
  pool: DbPool,
  userId: number,
  options: { env?: NodeJS.ProcessEnv } = {},
): Promise<FeedSnapshot | null> {
  const user = await findUserById(pool, userId)
  const profile = user?.profile
  if (!profile || profile.starredCount === 0) return null

  const [repos, feedback, signals, subscriptions] = await Promise.all([
    // 列表不需要向量：相似度由 pgvector 在库里算。
    findEnrichedRepos(pool, 500, { profileEmbedding: profile.embedding, includeEmbedding: false }),
    loadFeedback(pool, userId),
    listFeedbackSignals(pool, userId),
    loadSubscriptions(pool, userId),
  ])
  if (repos.length === 0) return null

  const env = options.env ?? process.env
  const internal = await loadSnapshotCoStar(
    pool,
    userId,
    repos.map((repo) => repo.fullName),
    env,
  )
  const version = versionForEnv(env)

  const context = buildFeedbackContext(feedback, signals)
  const ranked = rankForUser(
    profile,
    repos,
    Date.now(),
    context,
    subscriptions,
    internal.coStarBoost,
  )
  const diversified = diversifyRanking(ranked, { limit: FEED_SNAPSHOT_LIMIT })
  const ids = diversified.map((repo) => repo.id)
  if (ids.length === 0) return null

  await saveFeedSnapshot(pool, userId, ids, repos.length, internal.coStarEvidence, version)
  return {
    userId,
    ids,
    poolSize: repos.length,
    version,
    builtAt: new Date().toISOString(),
    coStarEvidence: internal.coStarEvidence,
  }
}

/**
 * 按快照顺序取一页仓库。快照缺失或过期时返回 null，调用方回退到实时排名。
 */
export async function loadFeedSnapshotPage(
  pool: DbPool,
  userId: number,
  limit: number,
  options: {
    profileEmbedding?: number[] | null
    snapshot?: FeedSnapshot | null
    env?: NodeJS.ProcessEnv
  } = {},
): Promise<EnrichedRepoRecord[] | null> {
  const snapshot =
    options.snapshot === undefined
      ? await loadFeedSnapshot(
          pool,
          userId,
          FEED_SNAPSHOT_MAX_AGE_MINUTES,
          options.env ?? process.env,
        )
      : options.snapshot
  if (!snapshot || snapshot.ids.length === 0) return null

  const ids = snapshot.ids.slice(0, Math.max(1, limit))
  const repos = await findEnrichedReposByIds(pool, ids, {
    profileEmbedding: options.profileEmbedding ?? null,
    includeEmbedding: false,
  })
  const byId = new Map(repos.map((repo) => [repo.id, repo]))
  const page = ids
    .map((id) => byId.get(id))
    .filter((repo): repo is EnrichedRepoRecord => Boolean(repo))
  return page.length > 0 ? page : null
}

/** 按快照时间从旧到新挑出需要重建的用户，供 worker 轮转。 */
export async function listUsersNeedingFeedSnapshot(
  pool: DbPool,
  limit = 20,
  env: NodeJS.ProcessEnv = process.env,
): Promise<number[]> {
  const { rows } = await pool.query<{ id: string }>(
    `SELECT u.id
     FROM users u
     LEFT JOIN feed_snapshots s ON s.user_id = u.id AND s.version = $2
     WHERE u.profile IS NOT NULL
     ORDER BY s.built_at ASC NULLS FIRST
     LIMIT $1`,
    [Math.max(1, Math.min(200, limit)), versionForEnv(env)],
  )
  return rows.map((row) => Number(row.id))
}
