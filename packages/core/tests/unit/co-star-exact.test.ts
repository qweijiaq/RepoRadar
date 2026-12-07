import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DbPool } from '../../src/db.js'
import { COSTAR_DEFERRED_KEY, coStarExact } from '../../src/co-star.js'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

interface FakePool {
  pool: DbPool
  queries: string[]
  calls: Array<{ text: string; params: unknown[] }>
}

function fakePool(
  rows: {
    intersections?: unknown[]
    samples?: unknown[]
    budget?: { date: string; used: number }
  } = {},
): FakePool {
  const queries: string[] = []
  const calls: Array<{ text: string; params: unknown[] }> = []
  const respond = (text: string, params: unknown[] = []) => {
    queries.push(text)
    calls.push({ text, params })
    if (text.includes('repo_stargazers s1')) return { rows: rows.intersections ?? [] }
    if (text.includes('SELECT value FROM app_settings')) {
      return { rows: rows.budget ? [{ value: rows.budget }] : [] }
    }
    if (text.includes('GROUP BY repo_full_name')) return { rows: rows.samples ?? [] }
    return { rows: [] }
  }
  const client = {
    query: async (text: string, params?: unknown[]) => respond(text, params),
    release: () => undefined,
  }
  const pool = {
    query: async (text: string, params?: unknown[]) => respond(text, params),
    connect: async () => client,
  } as unknown as DbPool
  return { pool, queries, calls }
}

function starPage(count: number, offset = 0) {
  return Array.from({ length: count }, (_, index) => ({
    starred_at: '2026-12-01T00:00:00Z',
    user: { login: `user-${offset + index}` },
  }))
}

interface CallLog {
  stargazerPages: number[]
  other: string[]
}

function stubFetch(pages: Record<string, unknown[]>): { log: CallLog } {
  const log: CallLog = { stargazerPages: [], other: [] }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/rate_limit')) {
        log.other.push(url.pathname)
        return jsonResponse({}, 500)
      }
      const page = Number(url.searchParams.get('page') ?? '1')
      log.stargazerPages.push(page)
      return jsonResponse(pages[String(page)] ?? [])
    }),
  )
  return { log }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('coStarExact 分页与上限', () => {
  it('按 maxPages 停止分页', async () => {
    const { log } = stubFetch({
      '1': starPage(100),
      '2': starPage(100, 100),
      '3': starPage(100, 200),
      '4': starPage(100, 300),
    })
    const { pool } = fakePool()

    await coStarExact(pool, 'acme/demo', { maxPages: 2 })

    expect(log.stargazerPages).toEqual([1, 2])
  })

  it('maxStargazers 限制页数时请求数不超过上限', async () => {
    const { log } = stubFetch({
      '1': starPage(100),
      '2': starPage(100, 100),
      '3': starPage(100, 200),
    })
    const { pool } = fakePool()

    await coStarExact(pool, 'acme/demo', { maxPages: 30, maxStargazers: 150 })

    expect(log.stargazerPages).toEqual([1, 2])
    expect(log.stargazerPages.length).toBeLessThanOrEqual(2)
  })

  it('超出缺省上限的参数被收敛到 30 页 / 3000 人', async () => {
    const { log } = stubFetch({})
    const { pool } = fakePool()

    await coStarExact(pool, 'acme/demo', { maxPages: 500, maxStargazers: 100_000 })

    expect(log.stargazerPages.length).toBeLessThanOrEqual(30)
  })

  it('样本为空时返回空数组且不写样本表', async () => {
    stubFetch({})
    const { pool, queries } = fakePool()

    const result = await coStarExact(pool, 'acme/demo', { maxPages: 3 })

    expect(result).toEqual([])
    expect(queries.some((text) => text.includes('INSERT INTO repo_stargazers'))).toBe(false)
  })

  it('抓到样本后按共同 star 数返回交集并写缓存', async () => {
    const { log } = stubFetch({ '1': starPage(100), '2': starPage(100, 100) })
    const { pool, queries } = fakePool({
      intersections: [{ repo_full_name: 'acme/other', shared: '42' }],
      samples: [
        { repo_full_name: 'acme/demo', n: '200' },
        { repo_full_name: 'acme/other', n: '57' },
      ],
    })

    const result = await coStarExact(pool, 'acme/demo', { maxPages: 2 })

    expect(log.stargazerPages).toEqual([1, 2])
    expect(result).toEqual([{ repoFullName: 'acme/other', sharedCount: 42, samplePairs: 57 }])
    expect(queries.some((text) => text.trim().startsWith('INSERT INTO co_star_cache'))).toBe(true)
  })

  it('仓库名空白时直接返回空数组，不发请求', async () => {
    const { log } = stubFetch({})
    const { pool } = fakePool()

    expect(await coStarExact(pool, '   ')).toEqual([])
    expect(log.stargazerPages).toEqual([])
    expect(log.other).toEqual([])
  })
})

describe('coStarExact 预算拒绝不写 deferredUntil', () => {
  function rateLimitStub(remaining: number): CallLog {
    const log: CallLog = { stargazerPages: [], other: [] }
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const url = new URL(String(input))
        if (url.pathname.endsWith('/rate_limit')) {
          log.other.push(url.pathname)
          return jsonResponse({ resources: { core: { remaining } } })
        }
        log.stargazerPages.push(Number(url.searchParams.get('page') ?? '1'))
        return jsonResponse(starPage(100))
      }),
    )
    return log
  }

  function deferredWrites(calls: Array<{ text: string; params: unknown[] }>) {
    return calls.filter((call) => call.params.includes(COSTAR_DEFERRED_KEY))
  }

  it('预算用量已满被拒时只跳过抓取，不写 costar.deferredUntil', async () => {
    const log = rateLimitStub(400)
    const { pool, calls } = fakePool({
      budget: { date: '2026-12-03', used: 100 },
      intersections: [{ repo_full_name: 'acme/other', shared: '7' }],
      samples: [
        { repo_full_name: 'acme/demo', n: '120' },
        { repo_full_name: 'acme/other', n: '90' },
      ],
    })

    const result = await coStarExact(pool, 'acme/demo', {
      maxPages: 3,
      token: 'ghp_test',
      today: '2026-12-03',
    })

    expect(log.stargazerPages).toEqual([])
    expect(deferredWrites(calls)).toEqual([])
    expect(result).toEqual([{ repoFullName: 'acme/other', sharedCount: 7, samplePairs: 90 }])
  })

  it('当日预算为 0 时同样不写 costar.deferredUntil', async () => {
    const log = rateLimitStub(0)
    const { pool, calls } = fakePool({ budget: { date: '2026-12-03', used: 0 } })

    const result = await coStarExact(pool, 'acme/demo', {
      maxPages: 3,
      token: 'ghp_test',
      today: '2026-12-03',
    })

    expect(result).toEqual([])
    expect(log.stargazerPages).toEqual([])
    expect(deferredWrites(calls)).toEqual([])
  })
})
