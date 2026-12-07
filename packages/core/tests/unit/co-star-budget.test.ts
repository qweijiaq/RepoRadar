import { afterEach, describe, expect, it, vi } from 'vitest'
import { GithubRateLimitError, fetchStargazers } from '../../src/github.js'
import {
  COSTAR_FALLBACK_QUOTA,
  computeDailyBudget,
  trackBudget,
} from '../../src/co-star.js'

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

function starPage(count: number, offset = 0) {
  return Array.from({ length: count }, (_, index) => ({
    starred_at: `2026-12-01T00:00:00Z`,
    user: { login: `user-${offset + index}` },
  }))
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('fetchStargazers', () => {
  it('pages through 100/100/40 stargazers, stops on the short page, and sends the star accept header', async () => {
    const pages: Record<string, unknown[]> = {
      '1': starPage(100),
      '2': starPage(100, 100),
      '3': starPage(40, 200),
    }
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = new URL(String(input))
      const page = url.searchParams.get('page') ?? ''
      const items = pages[page]
      return items ? jsonResponse(items) : jsonResponse([])
    })
    vi.stubGlobal('fetch', fetchMock)

    const stargazers = await fetchStargazers('ghp_test', 'acme/demo')

    expect(stargazers).toHaveLength(240)
    expect(stargazers[0]).toEqual({ login: 'user-0', starredAt: '2026-12-01T00:00:00Z' })
    expect(stargazers[239]).toEqual({ login: 'user-239', starredAt: '2026-12-01T00:00:00Z' })
    expect(fetchMock).toHaveBeenCalledTimes(3)
    const requests = (
      fetchMock.mock.calls as unknown as Array<[string, { headers: Record<string, string> }]>
    ).map(([input, init]) => ({ url: String(input), accept: init.headers.accept }))
    expect(requests.map((entry) => entry.url)).toEqual([
      'https://api.github.com/repos/acme/demo/stargazers?per_page=100&page=1',
      'https://api.github.com/repos/acme/demo/stargazers?per_page=100&page=2',
      'https://api.github.com/repos/acme/demo/stargazers?per_page=100&page=3',
    ])
    for (const request of requests) expect(request.accept).toBe('application/vnd.github.star+json')
  })

  it('respects the page cap derived from sampleLimit', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const page = Number(new URL(String(input)).searchParams.get('page') ?? '1')
      return jsonResponse(starPage(100, (page - 1) * 100))
    })
    vi.stubGlobal('fetch', fetchMock)

    const stargazers = await fetchStargazers(null, 'acme/demo', 200)

    expect(stargazers).toHaveLength(200)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('dedupes logins that repeat across pages', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const page = new URL(String(input)).searchParams.get('page') ?? '1'
      return page === '1' ? jsonResponse(starPage(100)) : jsonResponse(starPage(100))
    })
    vi.stubGlobal('fetch', fetchMock)

    const stargazers = await fetchStargazers(null, 'acme/demo', 500)

    expect(new Set(stargazers.map((item) => item.login)).size).toBe(stargazers.length)
    expect(stargazers).toHaveLength(100)
  })

  it('records starredAt as null when the response has no starred_at field', async () => {
    const fetchMock = vi.fn(async () => jsonResponse([{ login: 'plain-user' }]))
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchStargazers(null, 'acme/demo')).resolves.toEqual([
      { login: 'plain-user', starredAt: null },
    ])
  })

  it('403 with retry-after throws a GithubRateLimitError', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ message: 'You have exceeded a secondary rate limit.' }, 403, {
        'retry-after': '30',
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers()

    const promise = fetchStargazers('ghp_test', 'acme/demo')
    void promise.catch(() => undefined)
    await vi.runAllTimersAsync()

    const error = await promise.catch((err: unknown) => err)
    expect(error).toBeInstanceOf(GithubRateLimitError)
    expect((error as GithubRateLimitError).retryAfterMs).toBe(30_000)
    expect((error as GithubRateLimitError).status).toBe(403)
  })
})

describe('computeDailyBudget', () => {
  it('takes a quarter of the remaining quota by default', () => {
    expect(computeDailyBudget(4000)).toBe(1000)
    expect(computeDailyBudget(3500, 0.25)).toBe(875)
  })

  it('floors the result and never goes below zero', () => {
    expect(computeDailyBudget(4001)).toBe(1000)
    expect(computeDailyBudget(-500)).toBe(0)
    expect(computeDailyBudget(Number.NaN)).toBe(0)
  })

  it('keeps the fallback quota conservative so the daily budget cannot exceed it', () => {
    expect(COSTAR_FALLBACK_QUOTA).toBe(200)
    expect(computeDailyBudget(Math.min(3000, COSTAR_FALLBACK_QUOTA))).toBe(
      computeDailyBudget(COSTAR_FALLBACK_QUOTA),
    )
    expect(computeDailyBudget(Math.min(3000, COSTAR_FALLBACK_QUOTA))).toBeLessThan(
      computeDailyBudget(3000),
    )
  })
})

describe('trackBudget', () => {
  it('accumulates usage within the same day', () => {
    expect(trackBudget({ used: 300, date: '2026-12-03' }, 200, '2026-12-03', 1000)).toEqual({
      used: 500,
      date: '2026-12-03',
      allowed: true,
    })
  })

  it('rejects requests that would exceed the budget without accumulating them', () => {
    expect(trackBudget({ used: 900, date: '2026-12-03' }, 200, '2026-12-03', 1000)).toEqual({
      used: 900,
      date: '2026-12-03',
      allowed: false,
    })
  })

  it('allows requests that exactly fill the budget', () => {
    expect(trackBudget({ used: 900, date: '2026-12-03' }, 100, '2026-12-03', 1000)).toEqual({
      used: 1000,
      date: '2026-12-03',
      allowed: true,
    })
  })

  it('resets counters on a new day', () => {
    expect(trackBudget({ used: 950, date: '2026-12-02' }, 200, '2026-12-03', 1000)).toEqual({
      used: 200,
      date: '2026-12-03',
      allowed: true,
    })
    expect(trackBudget({ used: 950, date: '2026-12-02' }, 5000, '2026-12-03', 1000)).toEqual({
      used: 0,
      date: '2026-12-03',
      allowed: false,
    })
  })
})
