import { parseDependencySpecs, type DependencySpec } from './dependencies.js'

export function normalizeManifestDeps(files: { name: string; content: string }[]): string[] {
  const out = new Set<string>()
  for (const file of files) {
    let specs: DependencySpec[]
    try {
      specs = parseDependencySpecs(file.name, file.content)
    } catch {
      continue
    }
    for (const spec of specs) {
      if (spec.dev) continue
      out.add(`${spec.ecosystem}:${spec.name}`)
    }
  }
  return [...out].sort()
}
