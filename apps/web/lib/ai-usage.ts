import { recordLlmUsageRows, withLlmUsage, type DbPool } from '@repo-radar/core'

/**
 * 同步 AI 路径也统一记录用量，避免只有后台任务进入 llm_usage。
 */
export function trackAiUsage<T>(
  pool: DbPool,
  userId: number,
  kind: string,
  run: () => Promise<T>,
): Promise<T> {
  return withLlmUsage(run, (usage) => recordLlmUsageRows(pool, userId, null, kind, usage))
}
