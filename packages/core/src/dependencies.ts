/**
 * 从常见依赖清单里提取依赖名，用于判断候选是否已经在使用。
 */
export function extractDependencies(manifestName: string, manifest: string): string[] {
  const name = manifestName.toLowerCase()

  if (name === 'package.json') {
    try {
      const data = JSON.parse(manifest) as {
        dependencies?: Record<string, string>
        devDependencies?: Record<string, string>
        peerDependencies?: Record<string, string>
      }
      return [
        ...new Set([
          ...Object.keys(data.dependencies ?? {}),
          ...Object.keys(data.devDependencies ?? {}),
          ...Object.keys(data.peerDependencies ?? {}),
        ]),
      ]
    } catch {
      return []
    }
  }

  if (name === 'requirements.txt') {
    return manifest
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
      .map((line) => (line.split(/[=<>!~[ ]/)[0] ?? '').trim())
      .filter(Boolean)
  }

  if (name === 'go.mod') {
    return [...manifest.matchAll(/^\s*([\w./-]+)\s+v[\w.+-]+/gm)]
      .map((match) => match[1] ?? '')
      .filter(Boolean)
  }

  if (name === 'cargo.toml') {
    return [...new Set(parseCargoDependencies(manifest).map((spec) => spec.name))]
  }

  if (name === 'pyproject.toml') {
    const dependencies: string[] = []
    const block = manifest.match(/dependencies\s*=\s*\[([\s\S]*?)\]/)
    if (block?.[1]) {
      for (const match of block[1].matchAll(/["']([A-Za-z0-9_.-]+)/g)) {
        if (match[1]) dependencies.push(match[1])
      }
    }
    return [...new Set(dependencies)]
  }

  return []
}

export type DependencyEcosystem = 'npm' | 'pypi' | 'go' | 'cargo'

export interface DependencySpec {
  name: string
  declared: string | null
  ecosystem: DependencyEcosystem
  dev: boolean
}

/**
 * 解析直接依赖及其声明版本。只覆盖能查询注册表的 npm / PyPI。
 */
export function parseDependencySpecs(manifestName: string, manifest: string): DependencySpec[] {
  const name = manifestName.toLowerCase()

  if (name === 'package.json') {
    try {
      const data = JSON.parse(manifest) as {
        dependencies?: Record<string, string>
        devDependencies?: Record<string, string>
        peerDependencies?: Record<string, string>
      }
      const specs: DependencySpec[] = []
      for (const [dep, version] of Object.entries(data.dependencies ?? {})) {
        specs.push({ name: dep, declared: version, ecosystem: 'npm', dev: false })
      }
      for (const [dep, version] of Object.entries(data.devDependencies ?? {})) {
        specs.push({ name: dep, declared: version, ecosystem: 'npm', dev: true })
      }
      for (const [dep, version] of Object.entries(data.peerDependencies ?? {})) {
        specs.push({ name: dep, declared: version, ecosystem: 'npm', dev: false })
      }
      return specs
    } catch {
      return []
    }
  }

  if (name === 'requirements.txt') {
    const specs: DependencySpec[] = []
    for (const line of manifest.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('-')) continue
      const match = trimmed.match(/^([A-Za-z0-9_.-]+)(?:\[[^\]]*\])?\s*(.*)$/)
      if (!match?.[1]) continue
      const spec = match[2]?.trim() ?? ''
      specs.push({
        name: match[1],
        declared: spec.match(/[<>=!~].*/)?.[0] ?? null,
        ecosystem: 'pypi',
        dev: false,
      })
    }
    return specs
  }

  if (name === 'go.mod') {
    const specs: DependencySpec[] = []
    for (const line of manifest.split('\n')) {
      const match = line.match(/^\s*([^\s/]+\/[^\s]+)\s+v([\w.+-]+)/)
      if (match?.[1] && match[2]) {
        specs.push({ name: match[1], declared: `v${match[2]}`, ecosystem: 'go', dev: false })
      }
    }
    return specs
  }

  if (name === 'cargo.toml') {
    return parseCargoDependencies(manifest)
  }

  if (name === 'pyproject.toml') {
    const specs: DependencySpec[] = []
    const block = manifest.match(/dependencies\s*=\s*\[([\s\S]*?)\]/)
    if (block?.[1]) {
      for (const match of block[1].matchAll(/["']([A-Za-z0-9_.-]+)([^"']*)["']/g)) {
        if (match[1]) {
          specs.push({
            name: match[1],
            declared: match[2]?.match(/[<>=!~].*/)?.[0]?.trim() ?? null,
            ecosystem: 'pypi',
            dev: false,
          })
        }
      }
    }
    return specs
  }

  return []
}

function cargoSection(header: string): { dev: boolean; table: string | null } | null {
  const normalized = header.replace(/\s+/g, '')
  if (normalized === 'dependencies') return { dev: false, table: null }
  if (normalized === 'dev-dependencies') return { dev: true, table: null }
  const table = normalized.match(/^(dev-)?dependencies\.([A-Za-z0-9_-]+)$/)
  if (!table?.[2]) return null
  return { dev: Boolean(table[1]), table: table[2] }
}

function stripInlineComment(line: string): string {
  let quote: string | null = null
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]
    if (quote) {
      if (char === '\\') index += 1
      else if (char === quote) quote = null
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === '#') {
      return line.slice(0, index)
    }
  }
  return line
}

function braceDepth(text: string): number {
  let depth = 0
  let quote: string | null = null
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (quote) {
      if (char === '\\') index += 1
      else if (char === quote) quote = null
    } else if (char === '"' || char === "'") {
      quote = char
    } else if (char === '{') {
      depth += 1
    } else if (char === '}') {
      depth -= 1
    }
  }
  return depth
}

function cargoHeaderContent(line: string): string | null {
  const match = line.match(/^\[+([^\]]+)\]+$/)
  if (!match?.[1]) return null
  const content = match[1].trim()
  if (!content || content.startsWith('"') || content.startsWith("'") || content.includes('='))
    return null
  return content
}

function parseCargoDependencies(manifest: string): DependencySpec[] {
  const specs: DependencySpec[] = []
  let section: { dev: boolean; table: string | null } | null = null
  let pending: DependencySpec | null = null
  let buffer: string | null = null

  const pushSpec = (spec: DependencySpec) => {
    const existing = specs.find((item) => item.name === spec.name && item.dev === spec.dev)
    if (existing) {
      if (existing.declared === null) existing.declared = spec.declared
      return
    }
    specs.push(spec)
  }

  const flushPending = () => {
    if (pending) pushSpec(pending)
    pending = null
  }

  const consumeEntry = (text: string, dev: boolean) => {
    const dotted = text.match(/^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)\s*=\s*(.+)$/)
    if (dotted?.[1]) {
      pushSpec({
        name: dotted[1],
        declared:
          dotted[2] === 'version'
            ? (dotted[3]?.trim().match(/^["']([^"']+)["']/)?.[1] ?? null)
            : null,
        ecosystem: 'cargo',
        dev,
      })
      return
    }
    const entry = text.match(/^([A-Za-z0-9_-]+)\s*=\s*(.+)$/)
    if (!entry?.[1] || !entry[2]) return
    const value = entry[2].trim()
    const inlineTable = value.match(/^\{([\s\S]*)\}$/)?.[1]
    if (inlineTable !== undefined) {
      pushSpec({
        name: entry[1],
        declared: inlineTable.match(/\bversion\s*=\s*["']([^"']+)["']/)?.[1] ?? null,
        ecosystem: 'cargo',
        dev,
      })
      return
    }
    pushSpec({
      name: entry[1],
      declared: value.match(/^["']([^"']+)["']/)?.[1] ?? null,
      ecosystem: 'cargo',
      dev,
    })
  }

  for (const rawLine of manifest.split('\n')) {
    const line = stripInlineComment(rawLine).trim()
    const header = cargoHeaderContent(line)
    if (buffer !== null) {
      if (header !== null) {
        buffer = null
      } else {
        // 未闭合的内联表跨行拼接，避免续行被当成新依赖
        if (line) buffer = `${buffer} ${line}`
        if (braceDepth(buffer) > 0) continue
        consumeEntry(buffer, section?.dev ?? false)
        buffer = null
        continue
      }
    }
    if (!line) continue
    if (header !== null) {
      flushPending()
      section = cargoSection(header)
      if (section?.table) {
        pending = { name: section.table, declared: null, ecosystem: 'cargo', dev: section.dev }
      }
      continue
    }
    if (!section) continue
    if (pending) {
      const version = line.match(/^version\s*=\s*["']([^"']+)["']/)
      if (version?.[1]) pending.declared = version[1]
      continue
    }
    if (braceDepth(line) > 0) {
      buffer = line
      continue
    }
    consumeEntry(line, section.dev)
  }
  flushPending()
  return specs
}
