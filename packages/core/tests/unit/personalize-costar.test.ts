import { describe, expect, it } from 'vitest'
import {
  buildCoStarBoost,
  buildTasteProfile,
  COSTAR_BOOST_MAX,
  isCoStarEnabled,
  rankForUser,
} from '../../src/personalize.js'
import type { EnrichedRepoRecord } from '../../src/types.js'

const NOW = Date.parse('2026-10-30T00:00:00Z')

function makeRepo(overrides: Partial<EnrichedRepoRecord> = {}): EnrichedRepoRecord {
  return {
    id: 1,
    fullName: 'acme/tool',
    owner: 'acme',
    name: 'tool',
    description: null,
    htmlUrl: 'https://github.com/acme/tool',
    homepage: null,
    language: 'TypeScript',
    topics: ['cli'],
    stars: 100,
    forks: 1,
    openIssues: 0,
    license: 'MIT',
    archived: false,
    isFork: false,
    pushedAt: '2026-10-20T00:00:00Z',
    createdAt: '2024-01-01T00:00:00Z',
    summary: null,
    problem: null,
    audience: null,
    verdict: 'recommend',
    reason: null,
    qualityScore: 0.8,
    stars7d: null,
    embedding: null,
    verifyStatus: null,
    verifiedAt: null,
    ...overrides,
  }
}

const profile = buildTasteProfile({
  starred: [
    { topics: ['cli'], language: 'TypeScript', embedding: null },
    { topics: ['cli'], language: 'TypeScript', embedding: null },
  ],
})

function repos(): EnrichedRepoRecord[] {
  return [
    makeRepo({ id: 1, fullName: 'acme/alpha', qualityScore: 1 }),
    makeRepo({ id: 2, fullName: 'acme/beta', qualityScore: 0.5 }),
    makeRepo({ id: 3, fullName: 'acme/gamma', qualityScore: 0.5 }),
    makeRepo({ id: 4, fullName: 'acme/delta', qualityScore: 0.3 }),
  ]
}

describe('rankForUser 无 co-star 加成', () => {
  it('不传 boost 时排序与基础分和旧行为一致', () => {
    const plain = rankForUser(profile, repos(), NOW)
    const empty = rankForUser(profile, repos(), NOW, null, [], new Map())

    expect(empty.map((repo) => repo.fullName)).toEqual(plain.map((repo) => repo.fullName))
    expect(empty.map((repo) => repo.score)).toEqual(plain.map((repo) => repo.score))
    expect(plain.map((repo) => repo.fullName)).toEqual([
      'acme/alpha',
      'acme/beta',
      'acme/gamma',
      'acme/delta',
    ])
    expect(plain.every((repo) => repo.coStarBoost === undefined)).toBe(true)
  })

  it('空 boost Map 不改变分数', () => {
    const plain = rankForUser(profile, repos(), NOW)
    const withEmpty = rankForUser(profile, repos(), NOW, null, [], new Map<string, number>())
    expect(withEmpty.map((repo) => repo.score)).toEqual(plain.map((repo) => repo.score))
  })
})

describe('rankForUser co-star 加成', () => {
  it('只改排序信号，不改基础分与分数明细', () => {
    const plain = rankForUser(profile, repos(), NOW)
    const boosted = rankForUser(profile, repos(), NOW, null, [], new Map([['acme/delta', 1]]))

    expect(boosted.map((repo) => repo.fullName)[0]).toBe('acme/alpha')
    const baseByPlain = new Map(plain.map((repo) => [repo.fullName, repo.score]))
    for (const repo of boosted) {
      expect(repo.score).toBe(baseByPlain.get(repo.fullName))
      expect(repo.scoreBreakdown.total).toBe(repo.score)
      expect(repo.scoreBreakdown.global.total).toBe(
        plain.find((item) => item.fullName === repo.fullName)!.scoreBreakdown.global.total,
      )
    }
    expect(boosted.find((repo) => repo.fullName === 'acme/delta')!.coStarBoost).toBeCloseTo(0.1, 4)
    expect(boosted.find((repo) => repo.fullName === 'acme/alpha')!.coStarBoost).toBeUndefined()
  })

  it('加成同时写入 scoreBreakdown.coStar，主分不变', () => {
    const plain = rankForUser(profile, repos(), NOW)
    const boosted = rankForUser(profile, repos(), NOW, null, [], new Map([['acme/delta', 1]]))

    const delta = boosted.find((repo) => repo.fullName === 'acme/delta')!
    expect(delta.scoreBreakdown.coStar).toBeCloseTo(COSTAR_BOOST_MAX, 4)
    expect(delta.scoreBreakdown.coStar).toBe(delta.coStarBoost)
    expect(delta.scoreBreakdown.total).toBe(delta.score)
    expect(delta.score).toBe(plain.find((repo) => repo.fullName === 'acme/delta')!.score)

    const alpha = boosted.find((repo) => repo.fullName === 'acme/alpha')!
    expect(alpha.scoreBreakdown.coStar).toBeUndefined()
  })

  it('高 boost 可在同一基础分档内把候选提前', () => {
    const plain = rankForUser(profile, repos(), NOW)
    expect(plain.map((repo) => repo.fullName).slice(1, 3)).toEqual(['acme/beta', 'acme/gamma'])

    const boosted = rankForUser(profile, repos(), NOW, null, [], new Map([['acme/gamma', 1]]))
    expect(boosted.map((repo) => repo.fullName).slice(1, 3)).toEqual(['acme/gamma', 'acme/beta'])
    expect(boosted.map((repo) => repo.fullName)[0]).toBe('acme/alpha')
  })

  it('加成上限为 0.1，超出范围会被夹紧', () => {
    const boosted = rankForUser(
      profile,
      repos(),
      NOW,
      null,
      [],
      new Map([
        ['acme/delta', 42],
        ['acme/gamma', -3],
      ]),
    )
    const delta = boosted.find((repo) => repo.fullName === 'acme/delta')!
    const gamma = boosted.find((repo) => repo.fullName === 'acme/gamma')!
    expect(delta.coStarBoost).toBeCloseTo(COSTAR_BOOST_MAX, 4)
    expect(gamma.coStarBoost).toBe(0)
  })

  it('等加成下保持原有相对顺序（稳定排序）', () => {
    const boosted = rankForUser(
      profile,
      repos(),
      NOW,
      null,
      [],
      new Map([
        ['acme/beta', 0.5],
        ['acme/gamma', 0.5],
      ]),
    )
    expect(boosted.map((repo) => repo.fullName).slice(1, 3)).toEqual(['acme/beta', 'acme/gamma'])
  })

  it('被过滤的隐藏仓库不会因为 boost 重新出现', () => {
    const boosted = rankForUser(
      profile,
      [makeRepo({ fullName: 'acme/hidden', verdict: 'skip' })],
      NOW,
      null,
      [],
      new Map([['acme/hidden', 1]]),
    )
    expect(boosted).toHaveLength(0)
  })
})

describe('buildCoStarBoost', () => {
  it('按 sharedCount 归一到 0~1', () => {
    const boost = buildCoStarBoost([
      ['acme/a', { sharedCount: 60 }],
      ['acme/b', { sharedCount: 30 }],
      ['acme/c', { sharedCount: 20 }],
    ])
    expect(boost.get('acme/a')).toBe(1)
    expect(boost.get('acme/b')).toBe(0.5)
    expect(boost.get('acme/c')).toBeCloseTo(0.3333, 4)
  })

  it('空输入返回空 Map', () => {
    expect(buildCoStarBoost([]).size).toBe(0)
    expect(buildCoStarBoost([['acme/a', { sharedCount: 0 }]]).size).toBe(0)
  })

  it('NaN 与负数被钳制为 0，不影响其它候选的归一', () => {
    const boost = buildCoStarBoost([
      ['acme/nan', { sharedCount: Number.NaN }],
      ['acme/neg', { sharedCount: -12 }],
      ['acme/ok', { sharedCount: 25 }],
    ])
    expect(boost.get('acme/nan')).toBe(0)
    expect(boost.get('acme/neg')).toBe(0)
    expect(boost.get('acme/ok')).toBe(1)
  })

  it('全部非正数时返回空 Map', () => {
    const boost = buildCoStarBoost([
      ['acme/nan', { sharedCount: Number.NaN }],
      ['acme/neg', { sharedCount: -3 }],
    ])
    expect(boost.size).toBe(0)
  })
})

describe('isCoStarEnabled', () => {
  it('只有严格等于 "1" 才开启', () => {
    expect(isCoStarEnabled({} as NodeJS.ProcessEnv)).toBe(false)
    expect(isCoStarEnabled({ RADAR_CO_STAR: '' } as NodeJS.ProcessEnv)).toBe(false)
    expect(isCoStarEnabled({ RADAR_CO_STAR: 'true' } as NodeJS.ProcessEnv)).toBe(false)
    expect(isCoStarEnabled({ RADAR_CO_STAR: '0' } as NodeJS.ProcessEnv)).toBe(false)
    expect(isCoStarEnabled({ RADAR_CO_STAR: '1' } as NodeJS.ProcessEnv)).toBe(true)
  })
})
