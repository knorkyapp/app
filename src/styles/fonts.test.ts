// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { fontStack, isFont, systemFont, systemFontName } from './fonts'

describe('fonts', () => {
  it('accepts the built-in fonts and an installed font by name', () => {
    expect(isFont('iosevka')).toBe(true)
    expect(isFont('fira-code')).toBe(true)
    expect(isFont(systemFont('Cascadia Code'))).toBe(true)
  })

  it('rejects an installed font without a name, and anything else', () => {
    expect(isFont('system:')).toBe(false)
    expect(isFont('system:   ')).toBe(false)
    expect(isFont('comic-sans')).toBe(false)
    expect(isFont(42)).toBe(false)
  })

  it('reads the name back from an installed font', () => {
    expect(systemFontName(systemFont('Segoe UI'))).toBe('Segoe UI')
    expect(systemFontName('iosevka')).toBe(null)
  })

  it('puts an installed font first in the stack, quoted, with a fallback', () => {
    const stack = fontStack(systemFont('Segoe UI'))
    expect(stack.startsWith(`'Segoe UI', `)).toBe(true)
    expect(stack).toContain('sans-serif')
  })

  it('keeps quotes and backslashes in a font name from breaking out of the CSS string', () => {
    expect(fontStack(systemFont("Evil', red; x: '\\"))).toMatch(/^'Evil, red; x: ', /)
  })
})
