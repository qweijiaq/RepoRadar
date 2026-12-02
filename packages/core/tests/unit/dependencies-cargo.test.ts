import { describe, expect, it } from 'vitest'
import { extractDependencies, parseDependencySpecs } from '../../src/dependencies.js'
import { normalizeManifestDeps } from '../../src/deps-index.js'

describe('cargo manifest parsing', () => {
  it('marks [dev-dependencies] entries as dev', () => {
    const specs = parseDependencySpecs(
      'Cargo.toml',
      '[dependencies]\nserde = "1"\n\n[dev-dependencies]\nproptest = "1"\n',
    )
    expect(specs).toEqual([
      { name: 'serde', declared: '1', ecosystem: 'cargo', dev: false },
      { name: 'proptest', declared: '1', ecosystem: 'cargo', dev: true },
    ])
  })

  it('excludes [dev-dependencies] entries from normalized runtime deps', () => {
    const deps = normalizeManifestDeps([
      {
        name: 'Cargo.toml',
        content: '[dependencies]\nserde = "1"\n\n[dev-dependencies]\nproptest = "1"\n',
      },
    ])
    expect(deps).toEqual(['cargo:serde'])
  })

  it('supports [dependencies.x] and [dev-dependencies.x] table headers', () => {
    const manifest =
      '[dependencies.tokio]\nversion = "1.38"\nfeatures = ["full"]\n\n[dev-dependencies.tempfile]\nversion = "3"\n'
    expect(extractDependencies('Cargo.toml', manifest)).toEqual(['tokio', 'tempfile'])
    expect(parseDependencySpecs('Cargo.toml', manifest)).toEqual([
      { name: 'tokio', declared: '1.38', ecosystem: 'cargo', dev: false },
      { name: 'tempfile', declared: '3', ecosystem: 'cargo', dev: true },
    ])
    expect(normalizeManifestDeps([{ name: 'Cargo.toml', content: manifest }])).toEqual([
      'cargo:tokio',
    ])
  })

  it('keeps workspace = true entries by name with null declared version', () => {
    const manifest =
      '[dependencies]\nserde = { workspace = true }\ntokio = { version = "1", features = ["rt"] }\n\n[dependencies.anyhow]\nworkspace = true\n'
    expect(extractDependencies('Cargo.toml', manifest)).toEqual(['serde', 'tokio', 'anyhow'])
    expect(parseDependencySpecs('Cargo.toml', manifest)).toEqual([
      { name: 'serde', declared: null, ecosystem: 'cargo', dev: false },
      { name: 'tokio', declared: '1', ecosystem: 'cargo', dev: false },
      { name: 'anyhow', declared: null, ecosystem: 'cargo', dev: false },
    ])
    expect(normalizeManifestDeps([{ name: 'Cargo.toml', content: manifest }])).toEqual([
      'cargo:anyhow',
      'cargo:serde',
      'cargo:tokio',
    ])
  })

  it('ignores trailing comments on workspace = true in both forms', () => {
    const manifest =
      '[dependencies]\nserde = { workspace = true } # shared\n\n[dependencies.anyhow]\nworkspace = true # shared\n'
    expect(extractDependencies('Cargo.toml', manifest)).toEqual(['serde', 'anyhow'])
    expect(parseDependencySpecs('Cargo.toml', manifest)).toEqual([
      { name: 'serde', declared: null, ecosystem: 'cargo', dev: false },
      { name: 'anyhow', declared: null, ecosystem: 'cargo', dev: false },
    ])
  })

  it('does not create phantom deps from multi-line inline tables', () => {
    const manifest = '[dependencies]\nfoo = { version = "1",\n  features = ["a"] }\nbar = "2"\n'
    expect(extractDependencies('Cargo.toml', manifest)).toEqual(['foo', 'bar'])
    expect(parseDependencySpecs('Cargo.toml', manifest)).toEqual([
      { name: 'foo', declared: '1', ecosystem: 'cargo', dev: false },
      { name: 'bar', declared: '2', ecosystem: 'cargo', dev: false },
    ])
  })

  it('leaves non-dependency sections after [dependencies] alone', () => {
    const manifest = '[dependencies]\nserde = "1"\n\n[[bin]]\nname = "app"\npath = "src/main.rs"\n'
    expect(parseDependencySpecs('Cargo.toml', manifest)).toEqual([
      { name: 'serde', declared: '1', ecosystem: 'cargo', dev: false },
    ])
  })

  it('includes path and git dependencies by name', () => {
    const manifest =
      '[dependencies]\nlocal = { path = "../local" }\nremote = { git = "https://example.com/r.git", branch = "main" }\n'
    expect(extractDependencies('Cargo.toml', manifest)).toEqual(['local', 'remote'])
    expect(parseDependencySpecs('Cargo.toml', manifest)).toEqual([
      { name: 'local', declared: null, ecosystem: 'cargo', dev: false },
      { name: 'remote', declared: null, ecosystem: 'cargo', dev: false },
    ])
  })

  it('reads dotted workspace inheritance keys', () => {
    const manifest = '[dependencies]\nanyhow.workspace = true\nserde = { version = "1" }\n'
    expect(extractDependencies('Cargo.toml', manifest)).toEqual(['anyhow', 'serde'])
    expect(parseDependencySpecs('Cargo.toml', manifest)).toEqual([
      { name: 'anyhow', declared: null, ecosystem: 'cargo', dev: false },
      { name: 'serde', declared: '1', ecosystem: 'cargo', dev: false },
    ])
  })
})
