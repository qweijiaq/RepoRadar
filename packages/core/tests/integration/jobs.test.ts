import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { DbPool } from '../../src/db.js'
import {
  cancelJob,
  claimJob,
  countActiveJobs,
  createJob,
  failJob,
  findActiveJob,
  finishJob,
  getJob,
  isJobCancelled,
  listJobs,
  listQueuedJobs,
  markJobCancelled,
  markJobRunning,
  recoverStaleJobs,
  requeueJob,
  touchJobHeartbeat,
} from '../../src/jobs.js'
import { ensureUser } from '../../src/users.js'
import { createTestPool, dropTestDatabase, hasTestDatabase, truncateAll } from './setup.js'

describe.skipIf(!hasTestDatabase)('job queue integration', () => {
  let pool: DbPool | undefined
  let userId = 0

  beforeAll(async () => {
    pool = await createTestPool()
  })

  afterAll(async () => {
    await pool?.end()
    await dropTestDatabase()
  })

  beforeEach(async () => {
    if (!pool) return
    await truncateAll(pool)
    userId = await ensureUser(pool, {
      login: 'queue-user',
      displayName: 'Queue User',
      avatarUrl: null,
      githubId: 9001,
    })
  })

  it('同一任务只会被一个 worker 领到', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const jobId = await createJob(pool, {
      userId,
      kind: 'enrich',
      title: '富化 acme/radar',
      payload: { repo: 'acme/radar' },
    })

    expect(await listQueuedJobs(pool, 5)).toEqual([{ id: jobId, userId }])

    const claimed = await markJobRunning(pool, jobId, '准备中')
    expect(claimed?.attempts).toBe(1)
    expect(claimed?.maxAttempts).toBe(2)
    expect(claimed?.runToken).toBeTruthy()

    // 第二个 worker 再领同一个任务会拿到 null，不会重复执行。
    expect(await markJobRunning(pool, jobId)).toBeNull()
    expect((await getJob(pool, userId, jobId))?.status).toBe('running')
  })

  it('claimJob 并发领取返回不同任务（FOR UPDATE SKIP LOCKED）', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const first = await createJob(pool, { userId, kind: 'enrich', title: '富化 A', payload: {} })
    const second = await createJob(pool, { userId, kind: 'watch', title: '匹配 B', payload: {} })

    const claims = await Promise.all([claimJob(pool), claimJob(pool)])
    const claimed = claims.filter((job): job is NonNullable<typeof job> => job !== null)
    expect(claimed).toHaveLength(2)
    const claimedIds = claimed.map((job) => job.id)
    expect(new Set(claimedIds).size).toBe(2)
    expect(claimedIds.sort((a, b) => a - b)).toEqual([first, second])
    expect(claimed.every((job) => job.status === 'running' && job.runToken)).toBe(true)
    expect(await claimJob(pool)).toBeNull()
  })

  it('同一个排队中/运行中的任务会被复用，避免重复扣配额', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const jobId = await createJob(pool, { userId, kind: 'enrich', title: '富化', payload: {} })

    expect(await findActiveJob(pool, { userId, kind: 'enrich', title: '富化', payload: {} })).toBe(
      jobId,
    )
    await markJobRunning(pool, jobId)
    expect(await findActiveJob(pool, { userId, kind: 'enrich', title: '富化', payload: {} })).toBe(
      jobId,
    )

    await finishJob(pool, jobId, { href: '/r/acme/radar', label: '完成' })
    expect(
      await findActiveJob(pool, { userId, kind: 'enrich', title: '富化', payload: {} }),
    ).toBeNull()
  })

  it('并发插入同去重键的任务只有一个成功（唯一索引兜底）', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const input = { userId, kind: 'enrich' as const, title: '富化 acme/radar', payload: { repo: 'acme/radar' } }
    const results = await Promise.allSettled([createJob(pool, input), createJob(pool, input)])
    const fulfilled = results.filter((result) => result.status === 'fulfilled')
    const rejected = results.filter((result) => result.status === 'rejected')
    expect(fulfilled).toHaveLength(1)
    expect(rejected).toHaveLength(1)
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ code: '23505' })
    const jobId = (fulfilled[0] as PromiseFulfilledResult<number>).value
    expect(await findActiveJob(pool, input)).toBe(jobId)
  })

  it('取消请求会立即生效，运行中的任务保留 running 状态', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const jobId = await createJob(pool, { userId, kind: 'issue', title: '生成 Issue', payload: {} })
    await markJobRunning(pool, jobId)

    await cancelJob(pool, jobId)
    expect(await isJobCancelled(pool, jobId)).toBe(true)
    const running = await getJob(pool, userId, jobId)
    expect(running?.status).toBe('running')
    expect(running?.cancelRequested).toBe(true)

    await markJobCancelled(pool, jobId)
    expect((await getJob(pool, userId, jobId))?.status).toBe('cancelled')
  })

  it('完成任务会写入结果并从队列里移除', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const jobId = await createJob(pool, { userId, kind: 'enrich', title: '富化', payload: {} })
    const started = await markJobRunning(pool, jobId)
    await finishJob(pool, jobId, { href: '/r/acme/radar', label: '查看报告' }, started?.runToken ?? null)

    const job = await getJob(pool, userId, jobId)
    expect(job?.status).toBe('succeeded')
    expect(job?.result).toEqual({ href: '/r/acme/radar', label: '查看报告' })
    expect(await listQueuedJobs(pool, 5)).toEqual([])
  })

  it('run_token 不匹配的迟到写入不会覆盖终态', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const jobId = await createJob(pool, { userId, kind: 'enrich', title: '富化', payload: {} })
    await markJobRunning(pool, jobId)

    await finishJob(pool, jobId, { href: '/r/a', label: '错误 token' }, 'stale-token')
    expect((await getJob(pool, userId, jobId))?.status).toBe('running')

    await failJob(pool, jobId, '错误 token', 'stale-token')
    expect((await getJob(pool, userId, jobId))?.status).toBe('running')

    await requeueJob(pool, jobId, 'stale-token')
    expect((await getJob(pool, userId, jobId))?.status).toBe('running')

    const job = await getJob(pool, userId, jobId)
    await finishJob(pool, jobId, { href: '/r/a', label: '正确 token' }, job?.runToken ?? null)
    expect((await getJob(pool, userId, jobId))?.status).toBe('succeeded')
  })

  it('心跳超时且还能重试的任务被置回 queued，耗尽后才置 failed', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const jobId = await createJob(pool, { userId, kind: 'patch', title: '验证补丁', payload: {} })
    const started = await markJobRunning(pool, jobId)
    await pool.query(
      `UPDATE ai_jobs SET heartbeat_at = now() - INTERVAL '16 minutes' WHERE id = $1`,
      [jobId],
    )

    expect(await recoverStaleJobs(pool)).toBe(1)
    const requeued = await getJob(pool, userId, jobId)
    expect(requeued?.status).toBe('queued')
    expect(requeued?.attempts).toBe(2)
    expect(requeued?.runToken).toBeNull()
    expect(requeued?.error).toBeNull()

    const second = await markJobRunning(pool, jobId)
    expect(second?.attempts).toBe(3)
    await pool.query(
      `UPDATE ai_jobs SET heartbeat_at = now() - INTERVAL '16 minutes' WHERE id = $1`,
      [jobId],
    )
    expect(await recoverStaleJobs(pool)).toBe(1)
    const failed = await getJob(pool, userId, jobId)
    expect(failed?.status).toBe('failed')
    expect(failed?.error).toContain('心跳超时')
  })

  it('刚过执行超时但未超过回收阈值的任务不会被误判', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const jobId = await createJob(pool, { userId, kind: 'patch', title: '长时间验证', payload: {} })
    await markJobRunning(pool, jobId)
    // 12 分钟 > runner 的 10 分钟超时，但 < 15 分钟回收阈值。
    await pool.query(
      `UPDATE ai_jobs SET heartbeat_at = now() - INTERVAL '12 minutes' WHERE id = $1`,
      [jobId],
    )

    expect(await recoverStaleJobs(pool)).toBe(0)
    expect((await getJob(pool, userId, jobId))?.status).toBe('running')
  })

  it('迟到的完成结果不会覆盖已被回收的任务', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const jobId = await createJob(pool, { userId, kind: 'enrich', title: '富化', payload: {} })
    const started = await markJobRunning(pool, jobId)
    await pool.query(
      `UPDATE ai_jobs SET heartbeat_at = now() - INTERVAL '16 minutes' WHERE id = $1`,
      [jobId],
    )
    await recoverStaleJobs(pool)

    await finishJob(pool, jobId, { href: '/r/acme/radar', label: '迟到结果' }, started?.runToken ?? null)
    const job = await getJob(pool, userId, jobId)
    expect(job?.status).toBe('queued')
    expect(job?.result).toBeNull()

    // 被回收的任务重新领取后，旧 handler 的迟到结果同样不能覆盖新一轮。
    const claimed = await claimJob(pool)
    expect(claimed?.id).toBe(jobId)
    await finishJob(pool, jobId, { href: '/r/acme/radar', label: '迟到结果' }, started?.runToken ?? null)
    expect((await getJob(pool, userId, jobId))?.status).toBe('running')
  })

  it('已完成的任务不会被迟到的失败覆盖', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const jobId = await createJob(pool, { userId, kind: 'enrich', title: '富化', payload: {} })
    await markJobRunning(pool, jobId)
    await finishJob(pool, jobId, { href: '/r/acme/radar', label: '完成' })

    await failJob(pool, jobId, '迟到的失败')
    const job = await getJob(pool, userId, jobId)
    expect(job?.status).toBe('succeeded')
    expect(job?.result).toEqual({ href: '/r/acme/radar', label: '完成' })
  })

  it('排队中的任务可以直接失败（配额检查路径）', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const jobId = await createJob(pool, { userId, kind: 'enrich', title: '富化', payload: {} })

    await failJob(pool, jobId, 'AI 配额已用完')
    const job = await getJob(pool, userId, jobId)
    expect(job?.status).toBe('failed')
    expect(job?.error).toBe('AI 配额已用完')
  })

  it('心跳续期仅 run_token 匹配时生效，续期中的任务不会被回收插队', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const jobId = await createJob(pool, { userId, kind: 'patch', title: '验证补丁', payload: {} })
    const started = await markJobRunning(pool, jobId)
    await pool.query(
      `UPDATE ai_jobs SET heartbeat_at = now() - INTERVAL '16 minutes' WHERE id = $1`,
      [jobId],
    )

    expect(await touchJobHeartbeat(pool, jobId, 'stale-token')).toBe(false)
    expect(await recoverStaleJobs(pool)).toBe(1)
    expect((await getJob(pool, userId, jobId))?.status).toBe('queued')

    const claimed = await claimJob(pool)
    expect(claimed?.id).toBe(jobId)
    // 落败的旧一轮不能替新一轮续心跳，新一轮自己续则生效并躲过回收。
    await pool.query(
      `UPDATE ai_jobs SET heartbeat_at = now() - INTERVAL '16 minutes' WHERE id = $1`,
      [jobId],
    )
    expect(await touchJobHeartbeat(pool, jobId, started?.runToken ?? '')).toBe(false)
    expect(await touchJobHeartbeat(pool, jobId, claimed?.runToken ?? '')).toBe(true)
    expect(await recoverStaleJobs(pool)).toBe(0)
    expect((await getJob(pool, userId, jobId))?.status).toBe('running')
  })

  it('请求过取消的心跳超时任务回收后记为 cancelled 而非 failed', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const jobId = await createJob(pool, { userId, kind: 'patch', title: '验证补丁', payload: {} })
    await markJobRunning(pool, jobId)
    await cancelJob(pool, jobId)
    await pool.query(
      `UPDATE ai_jobs SET heartbeat_at = now() - INTERVAL '16 minutes' WHERE id = $1`,
      [jobId],
    )

    expect(await recoverStaleJobs(pool)).toBe(1)
    const job = await getJob(pool, userId, jobId)
    expect(job?.status).toBe('cancelled')
    expect(job?.progress).toBeNull()
    expect(await isJobCancelled(pool, jobId)).toBe(true)
  })

  it('failJob 返回本轮写入是否被接受', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const jobId = await createJob(pool, { userId, kind: 'enrich', title: '富化', payload: {} })
    const started = await markJobRunning(pool, jobId)

    expect(await failJob(pool, jobId, '迟到失败', 'stale-token')).toBe(false)
    expect((await getJob(pool, userId, jobId))?.status).toBe('running')

    expect(await failJob(pool, jobId, '真实失败', started?.runToken ?? null)).toBe(true)
    expect((await getJob(pool, userId, jobId))?.status).toBe('failed')

    expect(await failJob(pool, jobId, '重复失败', started?.runToken ?? null)).toBe(false)
  })

  it('listJobs 支持状态过滤，countActiveJobs 只统计排队和运行中', async () => {
    if (!pool) throw new Error('pool 未初始化')
    const queued = await createJob(pool, { userId, kind: 'enrich', title: '排队中', payload: {} })
    const running = await createJob(pool, { userId, kind: 'watch', title: '运行中', payload: {} })
    await markJobRunning(pool, running)
    const failed = await createJob(pool, { userId, kind: 'patch', title: '已失败', payload: {} })
    await pool.query(`UPDATE ai_jobs SET status = 'failed' WHERE id = $1`, [failed])

    expect(await countActiveJobs(pool, userId)).toBe(2)

    const failedJobs = await listJobs(pool, userId, 10, { status: 'failed' })
    expect(failedJobs.map((job) => job.id)).toEqual([failed])
    expect([queued, running]).toHaveLength(2)
  })
})
