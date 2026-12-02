import { afterEach, describe, expect, it, vi } from 'vitest'
import { GithubRateLimitError, GitHubApiError, fetchTokenScopes, searchRepos } from '../../src/github.js'
import { ingestRepos } from '../../src/discovery.js'
import { getNextToken } from '../../src/github-tokens.js'
import type { DbPool } from '../../src/db.js'

const repoItem = {
  id: 101,
  full_name: 'acme/tool',
  name: 'tool',
  owner: { login: 'acme' },
  description: null,
  html_url: 'https://github.com/acme/tool',
  homepage: null,
  language: 'TypeScript',
  topics: ['cli'],
  stargazers_count: 12,
  forks_count: 3,
  open_issues_count: 1,
  license: null,
  archived: false,
  fork: false,
  pushed_at: null,
  created_at: null,
}

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('github rate-limit classification', () => {
  it('403 with retry-after throws a retryable GithubRateLimitError carrying retryAfterMs', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ message: 'You have exceeded a secondary rate limit.' }, 403, { 'retry-after': '30' }),
    )
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers()
    const promise = searchRepos('topic:llm', {})
    void promise.catch(() => undefined)
    await vi.runAllTimersAsync()
    let error: unknown
    try {
      await promise
      expect.unreachable('searchRepos should reject')
    } catch (err) {
      error = err
    }
    expect(error).toBeInstanceOf(GithubRateLimitError)
    expect(error).toBeInstanceOf(Error)
    expect((error as GithubRateLimitError).retryAfterMs).toBe(30_000)
    expect((error as GithubRateLimitError).retryAt).toBeTypeOf('number')
    expect((error as GithubRateLimitError).status).toBe(403)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('403 secondary limit (x-ratelimit-remaining: 0) is retryable with reset-based retryAfterMs', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ message: 'You have exceeded a secondary rate limit. Please wait a bit before trying again.' }, 403, {
        'x-ratelimit-remaining': '0',
        'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 120),
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers()
    const promise = searchRepos('topic:llm', {})
    void promise.catch(() => undefined)
    await vi.runAllTimersAsync()
    let error: unknown
    try {
      await promise
      expect.unreachable('searchRepos should reject')
    } catch (err) {
      error = err
    }
    expect(error).toBeInstanceOf(GithubRateLimitError)
    const retryAfterMs = (error as GithubRateLimitError).retryAfterMs
    expect(retryAfterMs).toBeGreaterThan(100_000)
    expect(retryAfterMs).toBeLessThanOrEqual(120_000)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('429 is retryable even without retry headers', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ message: 'Too Many Requests' }, 429))
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers()
    const promise = searchRepos('topic:llm', {})
    void promise.catch(() => undefined)
    await vi.runAllTimersAsync()
    await expect(promise).rejects.toBeInstanceOf(GithubRateLimitError)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('retries rate-limited requests and succeeds when a later attempt returns 200', async () => {
    let call = 0
    const fetchMock = vi.fn(async () => {
      call += 1
      if (call === 1) return jsonResponse({ message: 'slow down' }, 403, { 'retry-after': '0' })
      return jsonResponse({ items: [repoItem] })
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers()
    const promise = searchRepos('topic:llm', {})
    void promise.catch(() => undefined)
    await vi.runAllTimersAsync()
    const repos = await promise
    expect(repos).toHaveLength(1)
    expect(repos[0]).toMatchObject({ fullName: 'acme/tool' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('backoff sleep has a 1s floor even when retry-after is 0', async () => {
    let call = 0
    const fetchMock = vi.fn(async () => {
      call += 1
      if (call === 1) return jsonResponse({ message: 'slow down' }, 403, { 'retry-after': '0' })
      return jsonResponse({ items: [repoItem] })
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers()
    const promise = searchRepos('topic:llm', {})
    void promise.catch(() => undefined)
    await vi.advanceTimersByTimeAsync(999)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    const repos = await promise
    expect(repos).toHaveLength(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('fetchTokenScopes never retries a rate-limited response (interactive path stays fast)', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ message: 'You have exceeded a secondary rate limit.' }, 403, { 'retry-after': '30' }),
    )
    vi.stubGlobal('fetch', fetchMock)
    await expect(fetchTokenScopes('ghp_test')).resolves.toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('401 is classified as auth error and never retried', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ message: 'Bad credentials' }, 401))
    vi.stubGlobal('fetch', fetchMock)
    const error = await searchRepos('topic:llm', {}).catch((err: unknown) => err)
    expect(error).toBeInstanceOf(GitHubApiError)
    expect(error).not.toBeInstanceOf(GithubRateLimitError)
    expect((error as GitHubApiError).status).toBe(401)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('403 bad-credentials without rate-limit signals is not treated as rate limited', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ message: 'Invalid credentials' }, 403, { 'x-ratelimit-remaining': '59' }),
    )
    vi.stubGlobal('fetch', fetchMock)
    const error = await searchRepos('topic:llm', {}).catch((err: unknown) => err)
    expect(error).toBeInstanceOf(GitHubApiError)
    expect(error).not.toBeInstanceOf(GithubRateLimitError)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

function fakePool(): { pool: DbPool; sqls: Array<{ sql: string; params: unknown[] }> } {
  const sqls: Array<{ sql: string; params: unknown[] }> = []
  const pool = {
    query: async (sql: string, params: unknown[] = []) => {
      sqls.push({ sql, params })
      if (sql.includes('INSERT INTO ingest_runs')) return { rows: [{ id: '1' }] }
      if (sql.includes('INSERT INTO repos')) return { rows: [{ id: '7', inserted: true }] }
      return { rows: [] }
    },
  } as unknown as DbPool
  return { pool, sqls }
}

describe('discovery resilience to per-query failures', () => {
  it('a 403 on one query does not abort the rest and marks the run partial', async () => {
    const fetchMock = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.includes('topic%3Aalpha')) {
        return jsonResponse({ message: 'You have exceeded a secondary rate limit.' }, 403, { 'retry-after': '0' })
      }
      return jsonResponse({ items: [repoItem] })
    })
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers()
    const { pool, sqls } = fakePool()
    const promise = ingestRepos(pool, {
      topics: ['alpha', 'beta'],
      delayMs: 200,
      pages: 1,
      perPage: 50,
    })
    void promise.catch(() => undefined)
    await vi.runAllTimersAsync()
    const result = await promise
    expect(result.failedQueries).toBeGreaterThan(0)
    expect(result.inserted).toBeGreaterThan(0)
    expect(result.seen).toBeGreaterThan(0)
    const finish = sqls.find((entry) => entry.sql.includes('UPDATE ingest_runs'))
    expect(finish).toBeDefined()
    expect(String(finish?.params[4])).toContain('partial')
  })

  it('a fully successful run reports zero failed queries and no partial error', async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ items: [repoItem] }))
    vi.stubGlobal('fetch', fetchMock)
    const { pool, sqls } = fakePool()
    const result = await ingestRepos(pool, { topics: ['beta'], delayMs: 200, pages: 1, perPage: 50 })
    expect(result.failedQueries).toBe(0)
    expect(result.inserted).toBeGreaterThan(0)
    const finish = sqls.find((entry) => entry.sql.includes('UPDATE ingest_runs'))
    expect(finish?.params[4]).toBeNull()
  })
})

describe('getNextToken rotation', () => {
  const tokens = [{ userId: 1 }, { userId: 2 }, { userId: 3 }]

  it('returns the most recently updated token first', () => {
    expect(getNextToken(tokens)?.userId).toBe(1)
  })

  it('rotates to the next token after the given one and wraps around', () => {
    expect(getNextToken(tokens, 1)?.userId).toBe(2)
    expect(getNextToken(tokens, 2)?.userId).toBe(3)
    expect(getNextToken(tokens, 3)?.userId).toBe(1)
  })

  it('falls back to the newest token for an unknown id and returns null when empty', () => {
    expect(getNextToken(tokens, 99)?.userId).toBe(1)
    expect(getNextToken([])).toBeNull()
    expect(getNextToken([], 1)).toBeNull()
  })
})
