import { coStarForUser, getPool, isCoStarEnabled, COSTAR_MIN_SHARED } from '@repo-radar/core'

export {
  depsIndexEnabled,
  loadDependencyCandidates,
  loadDependencySeeds,
  type DependencyCandidate,
} from '@repo-radar/core'

export interface CoStarEvidence {
  sharedCount: number
  matchedRepos: number
}

export function coStarEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return isCoStarEnabled(env)
}

export async function loadCoStarEvidence(
  userId: number,
  candidates: string[],
): Promise<Map<string, CoStarEvidence>> {
  if (!coStarEnabled()) return new Map()
  if (candidates.length === 0) return new Map()
  const matches = await coStarForUser(getPool(), userId, candidates, {
    minShared: COSTAR_MIN_SHARED,
  })
  const evidence = new Map<string, CoStarEvidence>()
  for (const [fullName, match] of matches) {
    if (match.sharedCount < COSTAR_MIN_SHARED) continue
    evidence.set(fullName, { sharedCount: match.sharedCount, matchedRepos: match.matchedRepos })
  }
  return evidence
}
