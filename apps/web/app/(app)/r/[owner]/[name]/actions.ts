'use server'

import { coStarExact, getPool, isCostarDeferred, isCoStarEnabled } from '@repo-radar/core'
import { auth } from '@/auth'
import { rateLimit } from '@/lib/rate-limit'
import { assertWritable } from '@/lib/readonly'
import { sessionAccessToken, sessionUser } from '@/lib/session'

export interface CoStarSimilarItem {
  repoFullName: string
  sharedCount: number
  samplePairs: number
}

export interface CoStarSimilarResult {
  status: 'ok' | 'empty' | 'limited' | 'deferred' | 'error' | 'disabled'
  items: CoStarSimilarItem[]
  retryAfter: number
}

const REPO_PATTERN = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/
const COSTAR_EXACT_WINDOW_MS = 60_000

export async function findSimilarByCoStarAction(fullName: string): Promise<CoStarSimilarResult> {
  const empty = (status: CoStarSimilarResult['status'], retryAfter = 0): CoStarSimilarResult => ({
    status,
    items: [],
    retryAfter,
  })
  if (!isCoStarEnabled()) return empty('disabled')
  const session = await auth()
  const currentUser = sessionUser(session)
  if (!currentUser) return empty('error')
  assertWritable(currentUser.login)

  const repo = fullName.trim()
  if (!REPO_PATTERN.test(repo)) return empty('error')

  const pool = getPool()
  if (await isCostarDeferred(pool)) return empty('deferred')

  const gate = rateLimit(`costar-exact:${currentUser.id}`, 1, COSTAR_EXACT_WINDOW_MS)
  if (!gate.allowed) return empty('limited', gate.retryAfter)

  const token = await sessionAccessToken(session)
  try {
    const pairs = await coStarExact(pool, repo, { token })
    const items = pairs.slice(0, 20).map((pair) => ({
      repoFullName: pair.repoFullName,
      sharedCount: pair.sharedCount,
      samplePairs: pair.samplePairs,
    }))
    return { status: items.length > 0 ? 'ok' : 'empty', items, retryAfter: 0 }
  } catch {
    return empty('error')
  }
}
