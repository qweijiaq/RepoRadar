import {
  addNotification,
  assertAiQuota,
  assertJobQuota,
  createJob,
  failJob,
  findActiveJob,
  finishJob,
  getJob,
  isJobCancelled,
  isQuotaError,
  jobUsesAi,
  markJobCancelled,
  markJobRunning,
  promptVersionForJob,
  recordLlmUsageRows,
  requeueJob,
  SCORING_VERSION,
  touchJobHeartbeat,
  updateJobProgress,
  withLlmUsage,
  type DbPool,
  type JobKind,
  type JobPayload,
  type JobRecord,
  type NewJob,
} from '@repo-radar/core'
import { runJobHandler } from './handlers.js'

const JOB_TIMEOUT_MS = 10 * 60 * 1000
const HEARTBEAT_KEEPALIVE_INTERVAL_MS = 30 * 1000
const MAX_CONCURRENT_PER_USER = clampInt(process.env.RADAR_USER_JOB_CONCURRENCY, 2, 1, 8)
const activeByUser = new Map<number, number>()

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = Number(raw)
  if (!Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(value)))
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function logJobError(context: string, error: unknown): void {
  console.error(`[jobs] ${context}：`, error instanceof Error ? error.message : error)
}

async function acquireUserSlot(
  userId: number,
  onWait?: () => Promise<unknown>,
): Promise<void> {
  while ((activeByUser.get(userId) ?? 0) >= MAX_CONCURRENT_PER_USER) {
    if (onWait) await onWait().catch(() => undefined)
    await sleep(1000)
  }
  activeByUser.set(userId, (activeByUser.get(userId) ?? 0) + 1)
}

function releaseUserSlot(userId: number): void {
  const next = Math.max(0, (activeByUser.get(userId) ?? 1) - 1)
  if (next === 0) activeByUser.delete(userId)
  else activeByUser.set(userId, next)
}

function withTimeout<T>(start: (signal: AbortSignal) => Promise<T>): {
  result: Promise<T>
  settled: Promise<void>
} {
  const ac = new AbortController()
  const handler = start(ac.signal)
  const settled = handler.then(
    () => undefined,
    () => undefined,
  )
  const result = new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      ac.abort()
      reject(new Error('任务执行超时（10 分钟）'))
    }, JOB_TIMEOUT_MS)
    void settled.then(() => clearTimeout(timer))
    handler.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
  return { result, settled }
}

function startHeartbeatKeepAlive(
  pool: DbPool,
  jobId: number,
  runToken: string | null,
): () => void {
  if (!runToken) return () => undefined
  let timer: ReturnType<typeof setInterval> | undefined
  const stop = () => {
    if (timer) clearInterval(timer)
    timer = undefined
  }
  timer = setInterval(() => {
    void touchJobHeartbeat(pool, jobId, runToken)
      .then((alive) => {
        if (!alive) stop()
      })
      .catch(() => undefined)
  }, HEARTBEAT_KEEPALIVE_INTERVAL_MS)
  return stop
}

async function runStartedJob(
  pool: DbPool,
  job: JobRecord,
  userId: number,
  runToken: string | null,
): Promise<void> {
  const { result, settled } = withTimeout((signal) =>
    withLlmUsage(
      () => runJobHandler(pool, job, userId, signal),
      (usage) => recordLlmUsageRows(pool, userId, job.id, job.kind, usage),
      { promptVersion: promptVersionForJob(job.kind), scoreVersion: SCORING_VERSION },
    ),
  )
  try {
    const finished = await result
    if (await isJobCancelled(pool, job.id)) {
      await markJobCancelled(pool, job.id)
      return
    }
    await finishJob(pool, job.id, finished, runToken)
  } catch (error) {
    const stopKeepAlive = startHeartbeatKeepAlive(pool, job.id, runToken)
    try {
      await settled
    } finally {
      stopKeepAlive()
    }
    if (await isJobCancelled(pool, job.id)) {
      await markJobCancelled(pool, job.id)
      return
    }

    const latest = await getJob(pool, userId, job.id)
    const message = error instanceof Error ? error.message : '未知错误'
    if (
      latest &&
      latest.status === 'running' &&
      latest.runToken === runToken &&
      latest.attempts < latest.maxAttempts
    ) {
      await requeueJob(pool, job.id, runToken)
      setTimeout(() => {
        void executeJob(pool, userId, job.id).catch((retryError) =>
          logJobError(`任务 #${job.id} 自动重试`, retryError),
        )
      }, 1500)
      return
    }

    console.error(`[jobs] ${job.kind} 任务失败：`, error)
    const recorded = await failJob(pool, job.id, message, runToken)
    if (recorded) {
      await addNotification(pool, userId, {
        kind: 'job',
        title: `任务失败：${job.title}`,
        body: message,
        url: '/tasks',
      })
    }
  }
}

async function failQuotaJob(
  pool: DbPool,
  job: JobRecord,
  userId: number,
  message: string,
  runToken: string | null,
): Promise<void> {
  const recorded = await failJob(pool, job.id, message, runToken)
  if (recorded) {
    await addNotification(pool, userId, {
      kind: 'job',
      title: `任务未执行：${job.title}`,
      body: message,
      url: '/tasks',
    })
  }
}

/** 处理一个已被 claimJob 原子领取的任务。 */
export async function runClaimedJob(pool: DbPool, job: JobRecord): Promise<void> {
  const userId = job.userId
  if (jobUsesAi(job.kind)) {
    try {
      await assertAiQuota(pool, userId)
    } catch (error) {
      if (isQuotaError(error)) {
        await failQuotaJob(pool, job, userId, error.message, job.runToken)
        return
      }
      throw error
    }
  }
  await acquireUserSlot(userId, () => updateJobProgress(pool, job.id, '等待该用户的任务槽位…'))
  try {
    await runStartedJob(pool, job, userId, job.runToken)
  } finally {
    releaseUserSlot(userId)
  }
}

export async function executeJob(pool: DbPool, userId: number, jobId: number): Promise<void> {
  const job = await getJob(pool, userId, jobId)
  if (!job || job.status !== 'queued') return

  if (jobUsesAi(job.kind)) {
    try {
      await assertAiQuota(pool, userId)
    } catch (error) {
      if (isQuotaError(error)) {
        await failQuotaJob(pool, job, userId, error.message, null)
        return
      }
      throw error
    }
  }

  await acquireUserSlot(userId)
  try {
    const started = await markJobRunning(pool, jobId, '准备中…')
    if (!started) return
    await runStartedJob(pool, job, userId, started.runToken)
  } finally {
    releaseUserSlot(userId)
  }
}

/**
 * 创建任务并在响应结束后执行，调用方不需要等待 AI 完成。
 */
export async function enqueueJob(
  pool: DbPool,
  input: {
    userId: number
    kind: JobKind
    title: string
    payload: JobPayload
  },
): Promise<number> {
  const job: NewJob = input
  const existing = await findActiveJob(pool, input)
  if (existing) return existing
  await assertJobQuota(pool, input.userId, input.kind)
  if (jobUsesAi(input.kind)) await assertAiQuota(pool, input.userId)
  let id: number
  try {
    id = await createJob(pool, job)
  } catch (error) {
    if ((error as { code?: string }).code === '23505') {
      const winner = await findActiveJob(pool, input)
      if (winner) return winner
    }
    throw error
  }
  if (process.env.RADAR_INLINE_JOBS !== '0') {
    setTimeout(() => {
      void executeJob(pool, input.userId, id).catch((error) =>
        logJobError(`任务 #${id} 内联执行`, error),
      )
    }, 0)
  }
  return id
}

/** 手动重试一个失败/取消的任务。 */
export async function resumeJob(pool: DbPool, userId: number, jobId: number): Promise<void> {
  const job = await getJob(pool, userId, jobId)
  if (!job || (job.status !== 'failed' && job.status !== 'cancelled')) return
  if (jobUsesAi(job.kind)) await assertAiQuota(pool, userId)
  const { retryJob } = await import('@repo-radar/core')
  await retryJob(pool, jobId)
  setTimeout(() => {
    void executeJob(pool, userId, jobId).catch((error) =>
      logJobError(`任务 #${jobId} 手动重试`, error),
    )
  }, 0)
}
