// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { ariaKeyShortcut, formatBindingText } from './format'

describe('formatBindingText', () => {
  it('renders Windows/Linux modifiers with plus signs', () => {
    expect(formatBindingText('mod-shift-t', false)).toBe('Ctrl+Shift+T')
  })

  it('renders macOS modifiers as symbols', () => {
    expect(formatBindingText('mod-shift-t', true)).toBe('⌘⇧T')
  })

  it('renders a chord as space-separated strokes', () => {
    expect(formatBindingText('ctrl-k ctrl-s', false)).toBe('Ctrl+K Ctrl+S')
  })

  it('renders named and punctuation keys readably', () => {
    expect(formatBindingText('mod-comma', false)).toBe('Ctrl+,')
    expect(formatBindingText('pageup', false)).toBe('Page Up')
    expect(formatBindingText('mod-up', false)).toBe('Ctrl+↑')
  })

  it('returns the raw text when it cannot be parsed', () => {
    expect(formatBindingText('mod-nope', false)).toBe('mod-nope')
  })
})

describe('ariaKeyShortcut', () => {
  it('names the keys as aria-keyshortcuts spells them', () => {
    expect(ariaKeyShortcut('mod-k', false)).toBe('Control+K')
    expect(ariaKeyShortcut('mod-k', true)).toBe('Meta+K')
    expect(ariaKeyShortcut('mod-alt-shift-t', false)).toBe('Control+Alt+Shift+T')
    expect(ariaKeyShortcut('mod-slash', false)).toBe('Control+/')
    expect(ariaKeyShortcut('mod-up', false)).toBe('Control+ArrowUp')
    expect(ariaKeyShortcut('pageup', false)).toBe('PageUp')
  })

  it('has nothing for a chord, which aria-keyshortcuts cannot express, or for nonsense', () => {
    expect(ariaKeyShortcut('ctrl-k ctrl-s', false)).toBeNull()
    expect(ariaKeyShortcut('mod-nope', false)).toBeNull()
  })
})
