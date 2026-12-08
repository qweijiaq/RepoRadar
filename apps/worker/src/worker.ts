import { hostname } from 'node:os'
import { fileURLToPath } from 'node:url'
import {
  alertRecipients,
  checkIntegrationImpacts,
  buildTeamDigest,
  buildTrendReport,
  buildWeeklyDigest,
  claimAlert,
  claimJob,
  createJob,
  createPool,
  earliestRealUserId,
  enqueueDelivery,
  enqueueWeeklyDigest,
  evaluateAlerts,
  fetchLatestRelease,
  findUserById,
  findUserByLogin,
  getAuthenticatedLogin,
  hasAuthSecret,
  hasReleaseEvents,
  isCostarDeferred,
  isGitHubAuthPaused,
  listPendingDeliveries,
  listReleaseWatchRepos,
  listReposNeedingManifestIndex,
  listReposNeedingSamples,
  listUsersNeedingFeedSnapshot,
  listUserGithubTokens,
  listUsersWithProfiles,
  isoWeekKey,
  listTeamMembers,
  listTeamsWithDigest,
  loadConfig,
  loadDiscoveryStatus,
  loadOpsConfig,
  loadStoredLlmConfig,
  loadTrendReport,
  logEvent,
  markDeliveryFailed,
  markDeliverySent,
  notifyReleaseSubscribers,
  persistDailyRanking,
  recordDailySnapshots,
  recordLlmUsageRows,
  recoverStaleJobs,
  refreshFeedSnapshot,
  resolveBaseUrl,
  resolveMailConfig,
  resolveNotificationEmail,
  runDiscovery,
  runRetentionIfDue,
  saveReleaseEvent,
  setSymbolSplitter,
  SYSTEM_LOGIN,
  syncRepoActivity,
  withLlmUsage,
  type JobPayload,
} from '@repo-radar/core'
import { sendMail, sendPushToUser } from '@repo-radar/core'
import { runClaimedJob } from './ai-jobs/runner.js'
import { splitWithTreeSitter } from './code-symbols.js'

try {
  process.loadEnvFile(fileURLToPath(new URL('../../../.env', import.meta.url)))
} catch {
  // 可选
}
try {
  process.loadEnvFile(fileURLToPath(new URL('../.env.local', import.meta.url)))
} catch {
  // 可选
}

if (process.env.NODE_ENV === 'production' && !hasAuthSecret()) {
  console.error('[worker] 生产环境缺少 AUTH_SECRET，拒绝启动。')
  process.exit(1)
}

const pool = createPool(loadConfig().databaseUrl)
const workerId = `${hostname()}:${process.pid}`
let stopping = false
let draining = false
let lastActivitySync = 0
let lastReleaseSync = 0
let lastDigestCheck = 0
let lastRetentionCheck = 0
let lastAlertCheck = 0
let lastDiscoveryCheck = 0
let lastDailySnapshotCheck = 0
let lastTrendBriefCheck = 0
let lastTeamDigestCheck = 0
let discoveryRunning = false
let discoveryRetryAt = 0
const ACTIVITY_INTERVAL = 15 * 60 * 1000
const RELEASE_INTERVAL = 15 * 60 * 1000
const DIGEST_INTERVAL = 30 * 60 * 1000
const RETENTION_CHECK_INTERVAL = 30 * 60 * 1000
const ALERT_CHECK_INTERVAL = 5 * 60 * 1000
const DELIVERY_INTERVAL = 5 * 1000
const DISCOVERY_CHECK_INTERVAL = 10 * 60 * 1000
const DAILY_SNAPSHOT_CHECK_INTERVAL = 10 * 60 * 1000
const TREND_BRIEF_CHECK_INTERVAL = 30 * 60 * 1000
const TEAM_DIGEST_CHECK_INTERVAL = 30 * 60 * 1000
const DISCOVERY_INTERVAL = 6 * 60 * 60 * 1000
const DISCOVERY_LOCK_KEY = 728413
const WORKER_CONCURRENCY = clampInt(process.env.RADAR_WORKER_CONCURRENCY, 2, 1, 8)
const SHUTDOWN_GRACE_MS = clampInt(process.env.RADAR_WORKER_SHUTDOWN_GRACE_MS, 20_000, 0, 120_000)
let lastDeliveryDrain = 0
let lastStaleRecoveryCheck = 0
const STALE_RECOVERY_INTERVAL = 5 * 60 * 1000
const inFlight = new Set<Promise<void>>()

function clampInt(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = Number(raw)
  if (!Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.trunc(value)))
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function scheduledActivity(): Promise<void> {
  if (Date.now() - lastActivitySync < ACTIVITY_INTERVAL) return
  lastActivitySync = Date.now()

  const stored = await listUserGithubTokens(pool)
  if (stored.length > 0) {
    for (const entry of stored) {
      if (stopping) break
      try {
        const result = await syncRepoActivity(pool, entry.userId, entry.login, entry.token, {
          maxProjects: 20,
        })
        console.log(`[worker] activity ${entry.login}: ${result.notifications} new`)
      } catch (error) {
        console.error(`[worker] activity ${entry.login} failed:`, error)
      }
      await sleep(300)
    }
    return
  }

  const token = loadConfig().githubToken
  if (!token) return
  try {
    const login = await getAuthenticatedLogin(token)
    if (!login) return
    const user = await findUserByLogin(pool, login)
    if (!user) return
    const result = await syncRepoActivity(pool, user.id, user.login, token, { maxProjects: 20 })
    console.log(`[worker] activity ${user.login}: ${result.notifications} new`)
  } catch (error) {
    console.error('[worker] activity sync failed:', error)
  }
}

async function scheduledReleases(): Promise<void> {
  if (Date.now() - lastReleaseSync < RELEASE_INTERVAL) return
  lastReleaseSync = Date.now()
  let watched: string[]
  try {
    watched = await listReleaseWatchRepos(pool)
  } catch (error) {
    console.error('[worker] release list failed:', error)
    return
  }
  if (watched.length === 0) return
  const token = loadConfig().githubToken ?? undefined
  let checked = 0
  let fresh = 0
  for (const fullName of watched) {
    if (stopping) break
    try {
      const known = await hasReleaseEvents(pool, fullName)
      const release = await fetchLatestRelease(fullName, token)
      checked += 1
      if (!release) continue
      const isNew = await saveReleaseEvent(pool, { repoFullName: fullName, ...release })
      if (isNew && known) {
        await notifyReleaseSubscribers(pool, { repoFullName: fullName, ...release })
        fresh += 1
      }
    } catch (error) {
      console.error(`[worker] release ${fullName} failed:`, error)
    }
    await sleep(300)
  }
  if (checked > 0) console.log(`[worker] releases checked ${checked}, new ${fresh}`)
}

async function scheduledWeeklyDigest(): Promise<void> {
  if (Date.now() - lastDigestCheck < DIGEST_INTERVAL) return
  lastDigestCheck = Date.now()
  try {
    const users = await listUsersWithProfiles(pool)
    for (const user of users) {
      if (stopping) break
      if (!user.prefs.notificationPrefs?.weeklyDigest) continue
      if (!resolveNotificationEmail(user)) continue
      try {
        const siteUrl = await resolveBaseUrl(pool)
        const digest = await buildWeeklyDigest(pool, user, { baseUrl: siteUrl, limit: 10 })
        if (digest.items.length === 0) continue
        const queued = await enqueueWeeklyDigest(pool, {
          userId: user.id,
          login: user.login,
          subject: digest.subject,
          text: digest.text,
          html: digest.html,
          baseUrl: siteUrl,
        })
        if (queued) console.log(`[worker] weekly digest queued for ${user.login}`)
      } catch (error) {
        console.error(`[worker] digest ${user.login} failed:`, error)
      }
    }
  } catch (error) {
    console.error('[worker] digest scan failed:', error)
  }
}

/** 每周给开启团队周报的团队成员发一封维护摘要；同一团队同一周只入队一次。 */
async function scheduledTeamDigests(): Promise<void> {
  if (Date.now() - lastTeamDigestCheck < TEAM_DIGEST_CHECK_INTERVAL) return
  lastTeamDigestCheck = Date.now()
  try {
    const teams = await listTeamsWithDigest(pool)
    if (teams.length === 0) return
    const siteUrl = await resolveBaseUrl(pool)
    const week = isoWeekKey(new Date())
    for (const team of teams) {
      if (stopping) break
      const digest = await buildTeamDigest(pool, team.id, team.name, siteUrl)
      if (!digest) continue
      const members = await listTeamMembers(pool, team.id)
      for (const member of members) {
        if (stopping) break
        const user = await findUserById(pool, member.userId)
        if (!user) continue
        const prefs = user.prefs.notificationPrefs
        if (!prefs?.emailNotifications) continue
        const email = resolveNotificationEmail(user)
        if (!email) continue
        await enqueueDelivery(pool, {
          userId: member.userId,
          channel: 'email',
          subject: digest.subject,
          body: digest.text,
          bodyHtml: digest.html,
          url: `/teams/${team.id}/maintain`,
          dedupeKey: `team-digest:${team.id}:${week}`,
        })
      }
      console.log(`[worker] team digest queued: ${team.name}`)
    }
  } catch (error) {
    console.error('[worker] team digest failed:', error)
  }
}

async function runScheduledDiscovery(): Promise<void> {
  // advisory lock 是连接级的，必须和 unlock 使用同一个连接。
  const client = await pool.connect()
  try {
    const lock = await client.query<{ locked: boolean }>(
      'select pg_try_advisory_lock($1) as locked',
      [DISCOVERY_LOCK_KEY],
    )
    if (!lock.rows[0]?.locked) return
    try {
      const status = await loadDiscoveryStatus(pool)
      if (status.lastRun && Date.now() - new Date(status.lastRun.at).getTime() < DISCOVERY_INTERVAL)
        return
      const config = loadConfig()
      const topics = config.search.topics
      if (topics.length === 0) return
      const llm = config.llm ?? (await loadStoredLlmConfig(pool))
      const stored = await listUserGithubTokens(pool)
      const token = stored[0]?.token ?? config.githubToken ?? null
      console.log(`[worker] discovery starting: ${topics.length} topics`)
      const enrichLimit = status.enrichedRepos < 100 ? 50 : 20
      const run = await accountPeriodicAi('discover', () =>
        runDiscovery(pool, {
          topics,
          token,
          llm,
          pages: 1,
          perPage: 30,
          enrichLimit,
          delayMs: 2200,
          sort: 'updated',
          freshDays: 120,
        }),
      )
      console.log(`[worker] discovery inserted ${run.inserted}, enriched ${run.enriched}`)
      logEvent('info', 'discovery.auto', { inserted: run.inserted, enriched: run.enriched, topics })
    } catch (error) {
      discoveryRetryAt = Date.now() + 30 * 60 * 1000
      logEvent('error', 'discovery.auto_failed', {
        error: error instanceof Error ? error.message : String(error),
      })
      console.error('[worker] discovery failed:', error)
    } finally {
      await client.query('select pg_advisory_unlock($1)', [DISCOVERY_LOCK_KEY])
    }
  } finally {
    client.release()
  }
}

async function scheduledDiscovery(): Promise<void> {
  if (discoveryRunning) return
  if (Date.now() < discoveryRetryAt) return
  if (Date.now() - lastDiscoveryCheck < DISCOVERY_CHECK_INTERVAL) return
  lastDiscoveryCheck = Date.now()
  if (process.env.DISCOVERY_AUTO === 'off') return
  try {
    const status = await loadDiscoveryStatus(pool)
    if (status.lastRun && Date.now() - new Date(status.lastRun.at).getTime() < DISCOVERY_INTERVAL)
      return
    discoveryRunning = true
    void runScheduledDiscovery().finally(() => {
      discoveryRunning = false
    })
  } catch (error) {
    console.error('[worker] discovery check failed:', error)
  }
}

async function scheduledRetention(): Promise<void> {
  if (Date.now() - lastRetentionCheck < RETENTION_CHECK_INTERVAL) return
  lastRetentionCheck = Date.now()
  try {
    const counts = await runRetentionIfDue(pool)
    if (counts) console.log(`[worker] retention cleaned ${counts.total} rows`)
  } catch (error) {
    console.error('[worker] retention cleanup failed:', error)
  }
}

const FEED_SNAPSHOT_INTERVAL = 30 * 60 * 1000
let lastFeedSnapshotAt = 0

/** 定期为用户预计算 feed 主列表快照，页面就不用每次排名 500 条。 */
const FEED_SNAPSHOT_BATCH = 3

async function scheduledFeedSnapshots(): Promise<void> {
  if (Date.now() - lastFeedSnapshotAt < FEED_SNAPSHOT_INTERVAL) return
  lastFeedSnapshotAt = Date.now()
  try {
    // 一次只重建少量快照：每个 500 仓的排序是重活，批量太大会长时间占住
    // 单线程事件循环，拖慢 job 泵的领取节拍。每重建一个就让出一次循环。
    const userIds = await listUsersNeedingFeedSnapshot(pool, FEED_SNAPSHOT_BATCH)
    for (const id of userIds) {
      if (stopping) break
      const snapshot = await refreshFeedSnapshot(pool, id)
      if (snapshot) console.log(`[worker] feed snapshot #${id}: ${snapshot.ids.length} items`)
      await yieldToLoop()
    }
  } catch (error) {
    console.error('[worker] feed snapshot failed:', error)
  }
}

const IMPACT_INTERVAL = 6 * 60 * 60 * 1000
let lastImpactCheckAt = 0

/** 已接入的库发新版本时，写一条回访并通知用户。 */
async function scheduledDailySnapshots(): Promise<void> {
  if (Date.now() - lastDailySnapshotCheck < DAILY_SNAPSHOT_CHECK_INTERVAL) return
  lastDailySnapshotCheck = Date.now()
  const { rows } = await pool.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM star_snapshots WHERE captured_on = CURRENT_DATE`,
  )
  if (Number(rows[0]?.count ?? 0) === 0) {
    const count = await recordDailySnapshots(pool)
    console.log(`[worker] 每日快照已记录：${count} 个仓库`)
  }
  const persisted = await pool.query(`SELECT 1 FROM daily_rankings WHERE date_key = CURRENT_DATE`)
  if ((persisted.rowCount ?? 0) === 0) {
    const items = await persistDailyRanking(pool)
    console.log(`[worker] 每日榜单已持久化：${items} 条`)
  }
}

async function scheduledTrendBrief(): Promise<void> {
  if (Date.now() - lastTrendBriefCheck < TREND_BRIEF_CHECK_INTERVAL) return
  lastTrendBriefCheck = Date.now()
  const latest = await loadTrendReport(pool)
  if (latest && Date.now() - Date.parse(latest.generatedAt) < 12 * 60 * 60 * 1000) return
  const llm = loadConfig().llm ?? (await loadStoredLlmConfig(pool).catch(() => null))
  if (!llm) return
  try {
    await accountPeriodicAi('trend-brief', () => buildTrendReport(pool, llm))
    console.log('[worker] 趋势简报已更新')
  } catch (error) {
    console.error('[worker] 趋势简报生成失败：', error)
  }
}

const DEPS_INDEX_INTERVAL = 10 * 60 * 1000
const DEPS_INDEX_BATCH = 20
let lastDepsIndexAt = 0

async function scheduledDepsIndex(): Promise<void> {
  if (process.env.RADAR_DEPS_INDEX === '0') return
  if (Date.now() - lastDepsIndexAt < DEPS_INDEX_INTERVAL) return
  lastDepsIndexAt = Date.now()
  try {
    // 授权失效期间不再灌 manifest 任务：它们只会 401 失败并挤占并发槽位。
    if (await isGitHubAuthPaused(pool)) return
    const ownerId = await periodicAiOwnerId()
    if (!ownerId) return
    const targets = await listReposNeedingManifestIndex(pool, DEPS_INDEX_BATCH)
    let queued = 0
    for (const target of targets) {
      if (stopping) break
      try {
        await createJob(pool, {
          userId: ownerId,
          kind: 'manifest-index',
          title: `依赖索引 ${target.fullName}`,
          payload: {
            repoFullName: target.fullName,
            ownerUserId: target.ownerUserId,
          } as JobPayload,
        })
        queued += 1
      } catch (error) {
        if ((error as { code?: string }).code !== '23505') throw error
      }
    }
    if (queued > 0) console.log(`[worker] manifest index queued: ${queued}`)
  } catch (error) {
    console.error('[worker] manifest index scheduling failed:', error)
  }
}

const STAR_SAMPLE_INTERVAL = 10 * 60 * 1000
const STAR_SAMPLE_BATCH = 5
let lastStarSampleAt = 0

async function scheduledStarSamples(): Promise<void> {
  if (process.env.RADAR_CO_STAR !== '1') return
  if (Date.now() - lastStarSampleAt < STAR_SAMPLE_INTERVAL) return
  lastStarSampleAt = Date.now()
  try {
    if (await isCostarDeferred(pool)) return
    if (await isGitHubAuthPaused(pool)) return
    const ownerId = await periodicAiOwnerId()
    if (!ownerId) return
    const targets = await listReposNeedingSamples(pool, { limit: 200 })
    let queued = 0
    for (const target of targets.slice(0, STAR_SAMPLE_BATCH)) {
      if (stopping) break
      try {
        await createJob(pool, {
          userId: ownerId,
          kind: 'star-sample',
          title: `Star 样本 ${target.fullName}`,
          payload: {
            repoFullName: target.fullName,
            ownerUserId: target.ownerUserId,
          } as JobPayload,
        })
        queued += 1
      } catch (error) {
        if ((error as { code?: string }).code !== '23505') throw error
      }
    }
    if (queued > 0) console.log(`[worker] star samples queued: ${queued}`)
  } catch (error) {
    console.error('[worker] star sample scheduling failed:', error)
  }
}

async function scheduledIntegrationImpacts(): Promise<void> {
  if (Date.now() - lastImpactCheckAt < IMPACT_INTERVAL) return
  lastImpactCheckAt = Date.now()
  try {
    const created = await checkIntegrationImpacts(pool, {
      token: loadConfig().githubToken ?? undefined,
      limit: 25,
    })
    if (created > 0) console.log(`[worker] integration impacts: ${created}`)
  } catch (error) {
    console.error('[worker] integration impact check failed:', error)
  }
}

async function scheduledAlerts(): Promise<void> {
  if (Date.now() - lastAlertCheck < ALERT_CHECK_INTERVAL) return
  lastAlertCheck = Date.now()
  try {
    const config = await loadOpsConfig(pool)
    if (!config.alertsEnabled) return
    const alerts = await evaluateAlerts(pool)
    if (alerts.length === 0) return
    const recipients = await alertRecipients(pool)
    if (recipients.length === 0) {
      logEvent('warn', 'alert.no_recipients', { count: alerts.length })
      return
    }
    const mail = await resolveMailConfig(pool)
    if (!mail) {
      logEvent('warn', 'alert.no_mail_channel', { count: alerts.length })
      return
    }
    for (const alert of alerts) {
      if (!(await claimAlert(pool, alert.key, config.cooldownMinutes))) continue
      for (const to of recipients) {
        try {
          await sendMail(mail, {
            to,
            subject: `[RepoRadar] ${alert.title}`,
            text: `${alert.body}

发生时间：${new Date().toLocaleString('zh-CN')}
运维面板：/ops
`,
          })
          logEvent('warn', 'alert.sent', { key: alert.key, recipient: to })
        } catch (error) {
          logEvent('error', 'alert.send_failed', {
            key: alert.key,
            error: error instanceof Error ? error.message : String(error),
          })
        }
      }
    }
  } catch (error) {
    logEvent('error', 'alert.check_failed', {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

async function pumpJobs(): Promise<void> {
  while (!stopping && inFlight.size < WORKER_CONCURRENCY) {
    const job = await claimJob(pool)
    if (!job) break
    const task = runClaimedJob(pool, job)
      .catch((error) => {
        console.error(`[worker] job #${job.id} crashed:`, error)
      })
      .finally(() => {
        inFlight.delete(task)
      })
    inFlight.add(task)
  }
}

async function scheduledStaleRecovery(): Promise<void> {
  if (Date.now() - lastStaleRecoveryCheck < STALE_RECOVERY_INTERVAL) return
  lastStaleRecoveryCheck = Date.now()
  const recovered = await recoverStaleJobs(pool)
  if (recovered > 0) console.log(`[worker] stale jobs recovered: ${recovered}`)
}

async function periodicAiOwnerId(): Promise<number> {
  const system = await pool.query<{ id: string }>('SELECT id FROM users WHERE login = $1', [
    SYSTEM_LOGIN,
  ])
  const systemId = Number(system.rows[0]?.id ?? 0)
  if (systemId) return systemId
  const owner = await earliestRealUserId(pool)
  return Number(owner ?? 0)
}

async function accountPeriodicAi<T>(kind: string, fn: () => Promise<T>): Promise<T> {
  const ownerId = await periodicAiOwnerId()
  if (!ownerId) return fn()
  return withLlmUsage(fn, (usage) => recordLlmUsageRows(pool, ownerId, null, kind, usage))
}

async function drainDeliveries(): Promise<void> {
  if (draining || Date.now() - lastDeliveryDrain < DELIVERY_INTERVAL) return
  draining = true
  lastDeliveryDrain = Date.now()
  try {
    const deliveries = await listPendingDeliveries(pool, 10)
    const mail = deliveries.some((delivery) => delivery.channel === 'email')
      ? await resolveMailConfig(pool)
      : null
    for (const delivery of deliveries) {
      if (stopping) break
      try {
        if (delivery.channel === 'email') {
          if (!mail) throw new Error('还没有配置邮件通道')
          if (!delivery.email?.trim()) throw new Error('用户没有通知邮箱')
          await sendMail(mail, {
            to: delivery.email,
            subject: delivery.subject,
            text: delivery.body ?? delivery.subject,
            html: delivery.bodyHtml,
          })
        } else {
          await sendPushToUser(pool, delivery.userId, {
            title: delivery.subject,
            body: delivery.body,
            url: delivery.url,
          })
        }
        await markDeliverySent(pool, delivery.id)
        console.log(`[worker] delivered ${delivery.channel} #${delivery.id} to ${delivery.login}`)
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error)
        await markDeliveryFailed(pool, delivery.id, message)
        console.error(`[worker] delivery #${delivery.id} failed:`, message)
      }
    }
  } catch (error) {
    console.error('[worker] delivery drain failed:', error)
  } finally {
    draining = false
  }
}

// 代码索引优先用 tree-sitter，加载失败时 core 会自动退回启发式切块。
setSymbolSplitter(splitWithTreeSitter)

// 定时任务与 job 泵分车道：collectors 里的 GitHub 扫描、周报、清理每个都要
// 串行发请求，若和 pumpJobs 排在同一条循环里，用户点「生成」后要等这一整轮
// 跑完才会被 claim。这里让 pump 每 2s 独立跑，collectors 自己按间隔节流。
const COLLECTOR_TICK_MS = 30 * 1000
let collectorsRunning = false
const yieldToLoop = () => new Promise<void>((resolve) => setImmediate(resolve))

async function collectorTick(): Promise<void> {
  if (collectorsRunning || stopping) return
  collectorsRunning = true
  try {
    await runCollectors()
  } finally {
    collectorsRunning = false
  }
}

async function runCollectors(): Promise<void> {
  const tasks: Array<[string, () => Promise<void>]> = [
    ['stale-recovery', scheduledStaleRecovery],
    ['deliveries', drainDeliveries],
    ['activity', scheduledActivity],
    ['releases', scheduledReleases],
    ['weekly-digest', scheduledWeeklyDigest],
    ['team-digests', scheduledTeamDigests],
    ['discovery', scheduledDiscovery],
    ['retention', scheduledRetention],
    ['feed-snapshots', scheduledFeedSnapshots],
    ['integration-impacts', scheduledIntegrationImpacts],
    ['deps-index', scheduledDepsIndex],
    ['star-samples', scheduledStarSamples],
    ['trend-brief', scheduledTrendBrief],
    ['daily-snapshots', scheduledDailySnapshots],
    ['alerts', scheduledAlerts],
  ]
  // 逐个 await 以保持各任务内部的节流与 advisory lock 语义不变，
  // 但任一任务抛错不再阻断后续任务与 job 泵。
  for (const [name, task] of tasks) {
    if (stopping) return
    try {
      await task()
    } catch (error) {
      console.error(`[worker] collector ${name} error:`, error)
    }
    // 让出一次事件循环，保证 job 泵在任意两个 collector 之间仍能按 2s 节拍领取。
    await yieldToLoop()
  }
}

async function loop(): Promise<void> {
  console.log(`[worker] started ${workerId}`)
  let lastCollectorTick = 0
  while (!stopping) {
    try {
      await pumpJobs()
    } catch (error) {
      console.error('[worker] job pump error:', error)
    }
    if (Date.now() - lastCollectorTick >= COLLECTOR_TICK_MS) {
      lastCollectorTick = Date.now()
      void collectorTick()
    }
    await sleep(2000)
  }
}

process.on('SIGINT', () => {
  stopping = true
})
process.on('SIGTERM', () => {
  stopping = true
})

void loop().finally(async () => {
  if (inFlight.size > 0) {
    console.log(
      `[worker] 等待 ${inFlight.size} 个在途任务结束（最多 ${Math.round(SHUTDOWN_GRACE_MS / 1000)} 秒）`,
    )
    const drained = await Promise.race([
      Promise.allSettled([...inFlight]).then(() => true),
      sleep(SHUTDOWN_GRACE_MS).then(() => false),
    ])
    if (!drained) {
      console.warn(`[worker] 宽限时间结束，仍有 ${inFlight.size} 个任务未完成，将由心跳回收。`)
      process.exit(0)
    }
  }
  await pool.end()
  console.log('[worker] stopped')
})
