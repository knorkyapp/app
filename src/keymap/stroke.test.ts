import { describe, it, expect } from 'vitest'
import {
  parseStroke,
  parseKeys,
  formatStroke,
  formatKeys,
  resolveStroke,
  eventCandidates,
  matchStroke,
  strokeFromEvent,
  hasModifier,
} from './stroke'

const ev = (init: Partial<KeyboardEventInit> & { key: string; code: string }) =>
  new KeyboardEvent('keydown', init)

describe('parseStroke', () => {
  it('parses modifiers in any order into a canonical stroke', () => {
    expect(parseStroke('shift-mod-k')).toEqual({
      mod: true,
      ctrl: false,
      alt: false,
      shift: true,
      cmd: false,
      key: 'k',
    })
  })

  it('accepts named and punctuation keys', () => {
    expect(parseStroke('mod-comma').key).toBe('comma')
    expect(parseStroke('escape').key).toBe('escape')
    expect(parseStroke('f12').key).toBe('f12')
  })

  it('is case insensitive', () => {
    expect(parseStroke('MOD-Shift-T')).toEqual(parseStroke('mod-shift-t'))
  })

  it('rejects an unknown key name', () => {
    expect(() => parseStroke('mod-nope')).toThrow(/unknown key/i)
  })

  it('rejects a stroke with no key', () => {
    expect(() => parseStroke('mod-')).toThrow()
    expect(() => parseStroke('')).toThrow()
  })
})

describe('formatStroke', () => {
  it('round-trips in canonical modifier order', () => {
    expect(formatStroke(parseStroke('shift-alt-mod-k'))).toBe('mod-alt-shift-k')
  })
})

describe('parseKeys / formatKeys', () => {
  it('splits a chord on whitespace', () => {
    const chord = parseKeys('ctrl-k ctrl-s')
    expect(chord).toHaveLength(2)
    expect(formatKeys(chord)).toBe('ctrl-k ctrl-s')
  })

  it('rejects an empty chord', () => {
    expect(() => parseKeys('   ')).toThrow()
  })
})

describe('resolveStroke', () => {
  it('maps mod to meta on macOS and ctrl elsewhere', () => {
    const s = parseStroke('mod-k')
    expect(resolveStroke(s, true)).toEqual({
      ctrl: false,
      alt: false,
      shift: false,
      meta: true,
      key: 'k',
    })
    expect(resolveStroke(s, false)).toEqual({
      ctrl: true,
      alt: false,
      shift: false,
      meta: false,
      key: 'k',
    })
  })

  it('maps cmd to meta on every platform', () => {
    expect(resolveStroke(parseStroke('cmd-k'), false).meta).toBe(true)
  })
})

describe('eventCandidates', () => {
  it('offers both the layout key and the physical code name', () => {
    const cands = eventCandidates(ev({ key: 'z', code: 'KeyY' }))
    expect(cands.map((c) => c.key).sort()).toEqual(['y', 'z'])
  })

  it('collapses duplicates when key and code agree', () => {
    expect(eventCandidates(ev({ key: 'k', code: 'KeyK' }))).toHaveLength(1)
  })

  it('keeps the digit available under shift', () => {
    const cands = eventCandidates(ev({ key: '§', code: 'Digit3', shiftKey: true }))
    expect(cands.map((c) => c.key)).toContain('3')
  })

  it('normalizes named keys', () => {
    expect(eventCandidates(ev({ key: 'Escape', code: 'Escape' }))[0].key).toBe('escape')
    expect(eventCandidates(ev({ key: ' ', code: 'Space' }))[0].key).toBe('space')
    expect(eventCandidates(ev({ key: 'ArrowUp', code: 'ArrowUp' }))[0].key).toBe('up')
    expect(eventCandidates(ev({ key: ',', code: 'Comma' }))[0].key).toBe('comma')
  })

  it('returns nothing for a bare modifier press', () => {
    expect(eventCandidates(ev({ key: 'Shift', code: 'ShiftLeft' }))).toEqual([])
  })

  it('names a punctuation key by what it types, not where it sits (German "-")', () => {
    // QWERTZ types "-" on the US "/" key: Ctrl+- must stay the browser's zoom-out
    const cands = eventCandidates(ev({ key: '-', code: 'Slash', ctrlKey: true }))
    expect(cands.map((c) => c.key)).toEqual(['minus'])
  })

  it('falls back to the physical punctuation key when the typed key has no name', () => {
    // a dead key or a letter outside the binding alphabet
    expect(eventCandidates(ev({ key: 'Dead', code: 'Equal' })).map((c) => c.key)).toEqual(['equal'])
    expect(eventCandidates(ev({ key: 'ö', code: 'Semicolon' })).map((c) => c.key)).toEqual([
      'semicolon',
    ])
  })

  it('keeps the physical letter, digit and F-key names on any layout', () => {
    expect(eventCandidates(ev({ key: 'ж', code: 'KeyZ' })).map((c) => c.key)).toEqual(['z'])
    expect(
      eventCandidates(ev({ key: '&', code: 'Digit7', shiftKey: true })).map((c) => c.key),
    ).toContain('7')
    expect(eventCandidates(ev({ key: 'F5', code: 'F5' })).map((c) => c.key)).toEqual(['f5'])
  })
})

describe('matchStroke', () => {
  it('matches when modifiers and one candidate agree', () => {
    const e = ev({ key: 'k', code: 'KeyK', ctrlKey: true })
    expect(matchStroke(parseStroke('mod-k'), eventCandidates(e), false)).toBe(true)
  })

  it('does not match when a modifier differs', () => {
    const e = ev({ key: 'k', code: 'KeyK', ctrlKey: true, shiftKey: true })
    expect(matchStroke(parseStroke('mod-k'), eventCandidates(e), false)).toBe(false)
  })

  it('matches the label key on a QWERTZ z press', () => {
    const e = ev({ key: 'z', code: 'KeyY', ctrlKey: true })
    expect(matchStroke(parseStroke('mod-z'), eventCandidates(e), false)).toBe(true)
  })
})

describe('strokeFromEvent', () => {
  it('builds a stroke for the recorder, preferring mod', () => {
    const e = ev({ key: 't', code: 'KeyT', ctrlKey: true, shiftKey: true })
    expect(formatStroke(strokeFromEvent(e, false)!)).toBe('mod-shift-t')
  })

  it('returns null for a bare modifier press', () => {
    expect(strokeFromEvent(ev({ key: 'Control', code: 'ControlLeft' }), false)).toBeNull()
  })
})

describe('hasModifier', () => {
  it('is false for a bare key', () => {
    expect(hasModifier(parseStroke('n'))).toBe(false)
    expect(hasModifier(parseStroke('mod-n'))).toBe(true)
  })
})
