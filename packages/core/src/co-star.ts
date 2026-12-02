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
