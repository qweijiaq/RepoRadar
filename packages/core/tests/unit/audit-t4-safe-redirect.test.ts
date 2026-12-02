import { describe, expect, it } from 'vitest'
import { safeInternalRedirect } from '../../src/utils.js'

const FALLBACK = '/safe-default'

describe('safeInternalRedirect', () => {
  it.each([
    ['/feed', '/feed'],
    ['/repos?tab=x', '/repos?tab=x'],
    ['/x#h', '/x#h'],
  ])('accepts internal target %s', (target, expected) => {
    expect(safeInternalRedirect(target, FALLBACK)).toBe(expected)
  })

  it.each([
    '//evil.com',
    '/\\evil',
    '/\t//evil.com',
    'https://evil.com',
    'javascript:alert(1)',
    '/\t\t//evil',
    '',
    '\\//evil.com',
  ])('falls back for %o', (target) => {
    expect(safeInternalRedirect(target, FALLBACK)).toBe(FALLBACK)
  })

  it('normalizes an internal target with query and hash', () => {
    expect(safeInternalRedirect('/feed?tab=collections#top', FALLBACK)).toBe('/feed?tab=collections#top')
  })
})
