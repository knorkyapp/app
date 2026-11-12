// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { entityGlyph } from './glyph'

describe('entityGlyph', () => {
  it('prefers the entity own icon', () => {
    expect(entityGlyph('Acme', '🚀')).toBe('🚀')
  })

  it('falls back to the capitalised first letter of the name', () => {
    expect(entityGlyph('acme corp')).toBe('A')
    expect(entityGlyph('acme corp', '')).toBe('A')
    expect(entityGlyph('acme corp', null)).toBe('A')
  })

  it('treats a whitespace-only icon as no icon', () => {
    expect(entityGlyph('Acme', '   ')).toBe('A')
  })

  it('ignores leading whitespace when taking the first letter', () => {
    expect(entityGlyph('  globex')).toBe('G')
  })

  it('returns an empty string for an empty name, rather than throwing', () => {
    expect(entityGlyph('')).toBe('')
  })
})
