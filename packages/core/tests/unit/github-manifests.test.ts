import { afterEach, describe, expect, it, vi } from 'vitest'
import { GithubRateLimitError, fetchRepoManifests } from '../../src/github.js'

const packageJson = JSON.stringify({
  name: 'demo',
  dependencies: { react: '^18.0.0' },
})

function rawResponse(body: string, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/plain', ...headers },
  })
}

function mockByFile(handlers: Record<string, () => Response>) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = String(input)
    const file = url.split('/contents/')[1] ?? ''
    const handler = handlers[file]
    if (!handler) return rawResponse('{"message":"Not Found"}', 404)
    return handler()
  })
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('fetchRepoManifests', () => {
  it('returns only the files that exist and skip 404s', async () => {
    const fetchMock = mockByFile({ 'package.json': () => rawResponse(packageJson) })
    vi.stubGlobal('fetch', fetchMock)

    const files = await fetchRepoManifests('ghp_test', 'acme/demo')

    expect(files).toEqual([{ name: 'package.json', content: packageJson }])
    expect(fetchMock).toHaveBeenCalledTimes(4)
    const requests = (
      fetchMock.mock.calls as unknown as Array<[string, { headers: Record<string, string> }]>
    ).map(([url, init]) => ({ url: String(url), accept: init.headers.accept }))
    expect(requests.map((entry) => entry.url)).toEqual([
      'https://api.github.com/repos/acme/demo/contents/package.json',
      'https://api.github.com/repos/acme/demo/contents/pyproject.toml',
      'https://api.github.com/repos/acme/demo/contents/go.mod',
      'https://api.github.com/repos/acme/demo/contents/Cargo.toml',
    ])
    for (const request of requests) expect(request.accept).toBe('application/vnd.github.raw+json')
  })

  it('returns an empty array when every manifest is missing', async () => {
    const fetchMock = mockByFile({})
    vi.stubGlobal('fetch', fetchMock)

    await expect(fetchRepoManifests(null, 'acme/empty')).resolves.toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('403 with retry-after throws a GithubRateLimitError', async () => {
    const fetchMock = vi.fn(async () =>
      rawResponse('{"message":"You have exceeded a secondary rate limit."}', 403, {
        'retry-after': '30',
      }),
    )
    vi.stubGlobal('fetch', fetchMock)
    vi.useFakeTimers()

    const promise = fetchRepoManifests('ghp_test', 'acme/demo')
    void promise.catch(() => undefined)
    await vi.runAllTimersAsync()

    const error = await promise.catch((err: unknown) => err)
    expect(error).toBeInstanceOf(GithubRateLimitError)
    expect((error as GithubRateLimitError).retryAfterMs).toBe(30_000)
    expect((error as GithubRateLimitError).status).toBe(403)
  })
})
