import { describe, expect, it } from 'vitest'
import { normalizeManifestDeps } from '../../src/deps-index.js'

describe('normalizeManifestDeps', () => {
  it('合并 npm 与 pyproject，排除 dev 依赖（若解析器标注）并去重', () => {
    const deps = normalizeManifestDeps([
      {
        name: 'package.json',
        content: JSON.stringify({
          dependencies: { react: '^18.0.0' },
          devDependencies: { vitest: '^5.0.0' },
        }),
      },
      { name: 'pyproject.toml', content: '[project]\ndependencies = ["requests>=2"]\n' },
    ])
    expect(deps).toContain('npm:react')
    expect(deps).toContain('pypi:requests')
    expect(deps).not.toContain('npm:vitest')
    expect(new Set(deps).size).toBe(deps.length)
  })

  it('畸形文件跳过，不抛错', () => {
    expect(normalizeManifestDeps([{ name: 'package.json', content: '{oops' }])).toEqual([])
  })

  it('同生态多文件合并去重', () => {
    const deps = normalizeManifestDeps([
      {
        name: 'package.json',
        content: JSON.stringify({ dependencies: { react: '^18.0.0', zod: '^3.0.0' } }),
      },
      { name: 'package.json', content: JSON.stringify({ dependencies: { react: '^19.0.0' } }) },
      { name: 'go.mod', content: 'module x\nrequire (\n  github.com/gin-gonic/gin v1.9.0\n)\n' },
      { name: 'go.mod', content: 'module y\nrequire github.com/gin-gonic/gin v1.10.0\n' },
    ])
    expect(deps).toEqual(['go:github.com/gin-gonic/gin', 'npm:react', 'npm:zod'])
  })

  it('输出已排序', () => {
    const deps = normalizeManifestDeps([
      {
        name: 'package.json',
        content: JSON.stringify({ dependencies: { zod: '^3.0.0', react: '^18.0.0' } }),
      },
      { name: 'pyproject.toml', content: '[project]\ndependencies = ["requests>=2", "attrs"]\n' },
    ])
    expect(deps).toEqual([...deps].sort())
    expect(deps).toEqual(['npm:react', 'npm:zod', 'pypi:attrs', 'pypi:requests'])
  })

  it('go.mod 与 Cargo.toml 归一化', () => {
    const deps = normalizeManifestDeps([
      { name: 'go.mod', content: 'module x\nrequire (\n  github.com/gin-gonic/gin v1.9.0\n)\n' },
      { name: 'Cargo.toml', content: '[dependencies]\nserde = "1"\n' },
    ])
    expect(deps).toContain('go:github.com/gin-gonic/gin')
    expect(deps).toContain('cargo:serde')
  })
})
