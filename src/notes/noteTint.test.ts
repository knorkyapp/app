// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { NOTE_COLORS, noteColor } from '@/domain/notes'
import { noteTint, tintOf } from './noteTint'

describe('noteTint', () => {
  it('mixes each colour into the theme surface', () => {
    for (const c of NOTE_COLORS) {
      expect(tintOf(c)['--note-bg']).toBe(
        `color-mix(in oklab, var(--note-${c}) var(--note-mix), var(--surface))`,
      )
      expect(tintOf(c)['--note-muted']).toBe(
        'color-mix(in oklab, var(--text) 50%, var(--text-muted))',
      )
      expect(noteTint({ color: c })).toEqual(tintOf(c))
    }
  })

  it('draws nothing for no colour or one this app does not know', () => {
    expect(noteTint({ color: null })).toEqual({})
    expect(noteTint({ color: 'neon' })).toEqual({})
    expect(noteColor({ color: 'neon' })).toBeNull()
    expect(noteColor({ color: 'teal' })).toBe('teal')
  })
})
