import { describe, it, expect } from 'vitest'
import { formatBindingText } from './format'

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
