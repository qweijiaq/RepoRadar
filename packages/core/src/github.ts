import { z } from 'zod'
import { sleep } from './utils.js'
import type { RepoInput } from './types.js'

export function githubApiBase(): string {
  return (process.env.GITHUB_API_BASE?.trim() || 'https://api.github.com').replace(/\/+$/, '')
}

export interface SearchWindow {
  min: number
  max: number | null
}

export interface QueryOptions {
  topics: string[]
  days: number
  windows: SearchWindow[]
  language?: string
  now?: Date
  /** 额外生成一组「最近创建」查询，用来发现刚出现的新项目。 */
  freshDays?: number
}

export interface SearchOptions {
  token?: string
  page?: number
  perPage?: number
  /** GitHub Search 排序；定时采集用 updated 可以发现新活跃项目。 */
  sort?: 'stars' | 'forks' | 'updated'
}

export interface GitHubRepoPayload {
  id?: number
  full_name: string
  name: string
  owner: { login: string }
  description: string | null
  html_url: string
  homepage: string | null
  language: string | null
  topics?: string[]
  stargazers_count: number
  forks_count: number
  open_issues_count: number
  license: { spdx_id?: string | null } | null
  archived: boolean
  fork: boolean
  pushed_at: string | null
  created_at: string | null
}

export const githubRepoPayloadSchema = z
  .object({
    id: z.number().int().optional(),
    full_name: z.string().min(1),
    name: z.string().min(1),
    owner: z.object({ login: z.string().min(1) }).passthrough(),
    description: z.string().nullable().optional(),
    html_url: z.string().url(),
    homepage: z.string().nullable().optional(),
    language: z.string().nullable().optional(),
    topics: z.array(z.string()).optional(),
    stargazers_count: z.number().int().nonnegative(),
    forks_count: z.number().int().nonnegative(),
    open_issues_count: z.number().int().nonnegative(),
    license: z
      .object({ spdx_id: z.string().nullable().optional() })
      .passthrough()
      .nullable()
      .optional(),
    archived: z.boolean(),
    fork: z.boolean(),
    pushed_at: z.string().nullable().optional(),
    created_at: z.string().nullable().optional(),
  })
  .passthrough()

export function parseGitHubRepoPayload(value: unknown): GitHubRepoPayload | null {
  const result = githubRepoPayloadSchema.safeParse(value)
  return result.success ? (result.data as GitHubRepoPayload) : null
}

export function buildSearchQueries(options: QueryOptions): string[] {
  const now = options.now ?? new Date()
  const since = new Date(now.getTime() - options.days * 86_400_000).toISOString().slice(0, 10)
  const topics = [...new Set(options.topics)]
  const queries: string[] = []

  for (const topic of topics) {
    for (const window of options.windows) {
      const parts = [
        `topic:${topic}`,
        `pushed:>=${since}`,
        'archived:false',
        'fork:false',
        window.max === null ? `stars:>=${window.min}` : `stars:${window.min}..${window.max}`,
      ]
      if (options.language) parts.push(`language:${options.language}`)
      queries.push(parts.join(' '))
    }
    if (options.freshDays && options.freshDays > 0) {
      const createdSince = new Date(now.getTime() - options.freshDays * 86_400_000)
        .toISOString()
        .slice(0, 10)
      const parts = [
        `topic:${topic}`,
        `pushed:>=${since}`,
        `created:>=${createdSince}`,
        'archived:false',
        'fork:false',
        'stars:>=50',
      ]
      if (options.language) parts.push(`language:${options.language}`)
      queries.push(parts.join(' '))
    }
  }
  // 不受 topic 限制的突破性新库：近半年建库、star 很高。
  if (options.freshDays && options.freshDays > 0) {
    const createdSince = new Date(now.getTime() - options.freshDays * 86_400_000)
      .toISOString()
      .slice(0, 10)
    queries.push(`created:>=${createdSince} stars:>=1000 archived:false fork:false`)
  }

  return queries
}

export function mapGitHubRepo(raw: GitHubRepoPayload): RepoInput {
  return {
    githubId: raw.id ?? null,
    fullName: raw.full_name,
    owner: raw.owner.login,
    name: raw.name,
    description: raw.description || null,
    htmlUrl: raw.html_url,
    homepage: raw.homepage || null,
    language: raw.language || null,
    topics: raw.topics ?? [],
    stars: raw.stargazers_count,
    forks: raw.forks_count,
    openIssues: raw.open_issues_count,
    license: raw.license?.spdx_id || null,
    archived: raw.archived,
    isFork: raw.fork,
    pushedAt: raw.pushed_at,
    createdAt: raw.created_at,
  }
}

function githubHeaders(token?: string, accept = 'application/vnd.github+json'): Record<string, string> {
  const headers: Record<string, string> = {
    accept,
    'x-github-api-version': '2022-11-28',
    'user-agent': 'repo-radar',
  }
  if (token) headers.authorization = `Bearer ${token}`
  return headers
}

export class GitHubApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'GitHubApiError'
    this.status = status
  }
}

export class GithubRateLimitError extends GitHubApiError {
  readonly retryAfterMs: number
  readonly retryAt: number

  constructor(status: number, message: string, retryAfterMs: number) {
    super(status, message)
    this.name = 'GithubRateLimitError'
    this.retryAfterMs = retryAfterMs
    this.retryAt = Date.now() + retryAfterMs
  }
}

const RATE_LIMIT_MAX_RETRIES = 2
const RATE_LIMIT_MAX_WAIT_MS = 120_000
const RATE_LIMIT_MIN_WAIT_MS = 1_000
const RATE_LIMIT_DEFAULT_WAIT_MS = 60_000

function parseRetryAfterMs(value: string | null): number | null {
  if (!value) return null
  const seconds = Number(value)
  if (Number.isFinite(seconds) && seconds >= 0) return Math.round(seconds * 1000)
  const date = Date.parse(value)
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : null
}

export async function ghError(response: Response): Promise<GitHubApiError> {
  const body = (await response.text()).slice(0, 300)
  const status = response.status
  const remaining = response.headers.get('x-ratelimit-remaining')
  const reset = response.headers.get('x-ratelimit-reset')
  const retryAfter = parseRetryAfterMs(response.headers.get('retry-after'))
  const secondary = response.headers.get('x-secondary-rate-limit')
  const hint =
    remaining === '0' && reset
      ? `（触发速率限制，约 ${new Date(Number(reset) * 1000).toLocaleTimeString()} 重置）`
      : ''
  const message = `GitHub API ${status}${hint}: ${body}`
  const rateLimited =
    status === 429 ||
    (status === 403 &&
      (retryAfter !== null ||
        secondary !== null ||
        remaining === '0' ||
        /rate limit/i.test(body)))
  if (rateLimited) {
    const resetMs = remaining === '0' && reset ? Number(reset) * 1000 - Date.now() : null
    const retryAfterMs = Math.max(0, retryAfter ?? resetMs ?? RATE_LIMIT_DEFAULT_WAIT_MS)
    return new GithubRateLimitError(status, message, retryAfterMs)
  }
  return new GitHubApiError(status, message)
}

async function ghFetch(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  maxRetries: number = RATE_LIMIT_MAX_RETRIES,
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) })
    if (response.ok || response.status === 404) return response
    const error = await ghError(response)
    if (error instanceof GithubRateLimitError && attempt < maxRetries) {
      // retryAfterMs 可能为 0（reset 窗口已过），退避加下限避免连续即时打限流端点
      await sleep(Math.max(RATE_LIMIT_MIN_WAIT_MS, Math.min(error.retryAfterMs, RATE_LIMIT_MAX_WAIT_MS)))
      continue
    }
    throw error
  }
}

export async function searchRepos(query: string, options: SearchOptions): Promise<RepoInput[]> {
  const params = new URLSearchParams({
    q: query,
    sort: options.sort ?? 'stars',
    order: 'desc',
    per_page: String(options.perPage ?? 50),
    page: String(options.page ?? 1),
  })
  const response = await ghFetch(
    `${githubApiBase()}/search/repositories?${params.toString()}`,
    githubHeaders(options.token),
    8000,
  )
  if (!response.ok) throw await ghError(response)
  const data = (await response.json()) as { items?: unknown }
  const repos: RepoInput[] = []
  let invalid = 0
  for (const item of Array.isArray(data.items) ? data.items : []) {
    const payload = parseGitHubRepoPayload(item)
    if (!payload) {
      invalid += 1
      continue
    }
    repos.push(mapGitHubRepo(payload))
  }
  if (invalid > 0) console.warn(`[github] 跳过 ${invalid} 个结构异常的搜索结果`)
  return repos
}

export async function fetchRepo(fullName: string, token?: string): Promise<RepoInput | null> {
  const response = await ghFetch(`${githubApiBase()}/repos/${fullName}`, githubHeaders(token), 10_000)
  if (response.status === 404) return null
  if (!response.ok) throw await ghError(response)
  const payload = parseGitHubRepoPayload(await response.json())
  if (!payload) throw new GitHubApiError(502, 'GitHub 返回的仓库结构不符合预期')
  return mapGitHubRepo(payload)
}

export async function fetchReadme(fullName: string, token: string): Promise<string | null> {
  const response = await ghFetch(
    `${githubApiBase()}/repos/${fullName}/readme`,
    githubHeaders(token, 'application/vnd.github.raw'),
    10_000,
  )
  if (response.status === 404) return null
  if (!response.ok) throw await ghError(response)
  return (await response.text()).slice(0, 20_000)
}

const CREDENTIAL_PATTERN = /^[A-Za-z0-9._-]+$/

export interface LatestRelease {
  tag: string
  name: string | null
  url: string | null
  publishedAt: string | null
}

export async function fetchLatestRelease(fullName: string, token?: string): Promise<LatestRelease | null> {
  const response = await ghFetch(
    `${githubApiBase()}/repos/${fullName}/releases/latest`,
    githubHeaders(token),
    10_000,
  )
  if (response.status === 404) return null
  if (!response.ok) throw await ghError(response)

  const data = (await response.json()) as {
    tag_name?: string
    name?: string | null
    html_url?: string
    published_at?: string | null
  }
  if (!data.tag_name) return null
  return {
    tag: data.tag_name,
    name: data.name ?? null,
    url: data.html_url ?? null,
    publishedAt: data.published_at ?? null,
  }
}

export function isValidGithubClientId(value: string): boolean {
  const trimmed = value.trim()
  return trimmed.length >= 10 && trimmed.length <= 100 && CREDENTIAL_PATTERN.test(trimmed)
}

export function isValidGithubClientSecret(value: string): boolean {
  const trimmed = value.trim()
  return trimmed.length >= 20 && trimmed.length <= 200 && CREDENTIAL_PATTERN.test(trimmed)
}

export interface RepoFile {
  path: string
  content: string
  truncated: boolean
}

export async function fetchRepoFile(
  fullName: string,
  path: string,
  token?: string,
  maxBytes = 60_000,
): Promise<RepoFile | null> {
  const encoded = path
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
  const response = await ghFetch(
    `${githubApiBase()}/repos/${fullName}/contents/${encoded}`,
    githubHeaders(token, 'application/vnd.github.raw'),
    10_000,
  )
  if (response.status === 404) return null
  if (!response.ok) throw await ghError(response)
  const text = await response.text()
  return {
    path,
    content: text.slice(0, maxBytes),
    truncated: text.length > maxBytes,
  }
}


const MANIFEST_FILES = ['package.json', 'pyproject.toml', 'go.mod', 'Cargo.toml'] as const

export async function fetchRepoManifests(
  token: string | null,
  fullName: string,
): Promise<{ name: string; content: string }[]> {
  const files: { name: string; content: string }[] = []
  for (const name of MANIFEST_FILES) {
    const response = await ghFetch(
      `${githubApiBase()}/repos/${fullName}/contents/${name}`,
      githubHeaders(token ?? undefined, 'application/vnd.github.raw+json'),
      10_000,
    )
    if (response.status === 404) continue
    if (!response.ok) throw await ghError(response)
    files.push({ name, content: await response.text() })
  }
  return files
}

export async function fetchStargazers(
  token: string | null,
  fullName: string,
  sampleLimit = 500,
): Promise<{ login: string; starredAt: string | null }[]> {
  const limit = Math.max(0, Math.floor(sampleLimit))
  const maxPages = Math.ceil(limit / 100)
  const out: { login: string; starredAt: string | null }[] = []
  const seen = new Set<string>()
  for (let page = 1; page <= maxPages; page++) {
    const response = await ghFetch(
      `${githubApiBase()}/repos/${fullName}/stargazers?per_page=100&page=${page}`,
      githubHeaders(token ?? undefined, 'application/vnd.github.star+json'),
      10_000,
    )
    if (!response.ok) throw await ghError(response)
    const items = (await response.json()) as unknown
    const entries = Array.isArray(items) ? items : []
    for (const entry of entries) {
      const item = entry as { starred_at?: string | null; user?: { login?: string } }
      const login = item.user?.login ?? (entry as { login?: string }).login
      if (!login) continue
      const key = login.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ login, starredAt: item.starred_at ?? null })
      if (out.length >= limit) return out
    }
    if (entries.length < 100) break
  }
  return out
}

/**
 * 读取 token 当前剩余的 core 配额（GET /rate_limit 不计入配额）。
 * token 缺失或响应异常时返回 null，调用方按未知处理。
 */
export async function fetchRateLimitRemaining(token: string | null): Promise<number | null> {
  try {
    const response = await ghFetch(
      `${githubApiBase()}/rate_limit`,
      githubHeaders(token ?? undefined),
      8000,
      0,
    )
    if (!response.ok) return null
    const data = (await response.json()) as { resources?: { core?: { remaining?: number } } }
    const remaining = data.resources?.core?.remaining
    return typeof remaining === 'number' && Number.isFinite(remaining) ? remaining : null
  } catch {
    return null
  }
}

/**
 * 读取 OAuth token 实际授予的 scope（GitHub 在响应头 x-oauth-scopes 返回）。
 * 细粒度 token 可能没有该响应头，此时返回 null，调用方应按未知处理。
 */
export async function fetchTokenScopes(token: string): Promise<string[] | null> {
  try {
    // 交互路径（token 绑定/校验）：不退避重试，限流也立即失败返回 null
    const response = await ghFetch(`${githubApiBase()}/user`, githubHeaders(token), 8000, 0)
    if (!response.ok) return null
    const raw = response.headers.get('x-oauth-scopes')
    if (raw === null) return null
    return raw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  } catch {
    return null
  }
}

export interface OpenIssue {
  number: number
  title: string
  url: string
  labels: string[]
  comments: number
  updatedAt: string | null
}

/** 拉取仓库最近的 open issue（过滤掉 Pull Request）。 */
export async function listOpenIssues(
  fullName: string,
  options: { token?: string | null; limit?: number } = {},
): Promise<OpenIssue[]> {
  const perPage = Math.max(5, Math.min(50, options.limit ?? 30))
  const response = await ghFetch(
    `${githubApiBase()}/repos/${fullName}/issues?state=open&sort=updated&direction=desc&per_page=${perPage}`,
    githubHeaders(options.token ?? undefined),
    10_000,
  )
  if (!response.ok) throw await ghError(response)
  const items = (await response.json()) as Array<{
    number?: number
    title?: string
    html_url?: string
    labels?: Array<{ name?: string } | string>
    comments?: number
    updated_at?: string | null
    pull_request?: unknown
  }>
  if (!Array.isArray(items)) return []
  return items
    .filter((item) => !item.pull_request && typeof item.number === 'number' && typeof item.title === 'string')
    .map((item) => ({
      number: item.number as number,
      title: item.title as string,
      url: item.html_url ?? `https://github.com/${fullName}/issues/${item.number}`,
      labels: (item.labels ?? [])
        .map((label) => (typeof label === 'string' ? label : (label.name ?? '')))
        .filter(Boolean),
      comments: item.comments ?? 0,
      updatedAt: item.updated_at ?? null,
    }))
}

/** 列出仓库 HEAD 的全部文件路径（用于代码索引挑选入口文件）。 */
export async function listRepoTree(fullName: string, token?: string): Promise<string[]> {
  const response = await ghFetch(
    `${githubApiBase()}/repos/${fullName}/git/trees/HEAD?recursive=1`,
    githubHeaders(token),
    10_000,
  )
  if (!response.ok) throw await ghError(response)
  const data = (await response.json()) as { tree?: Array<{ path?: string; type?: string }> }
  if (!Array.isArray(data.tree)) return []
  return data.tree
    .filter((entry) => entry.type === 'blob' && typeof entry.path === 'string')
    .map((entry) => entry.path as string)
}
