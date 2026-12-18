// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { noteRoute } from './noteRoute'

describe('noteRoute', () => {
  it('keeps the open side panel', () => {
    expect(noteRoute('n1', 'notes')).toEqual({ path: '/notes/n1', query: { panel: 'notes' } })
  })

  it('is the bare page without a panel', () => {
    expect(noteRoute('n1', undefined)).toBe('/notes/n1')
    expect(noteRoute('n1', null)).toBe('/notes/n1')
    expect(noteRoute('n1', '')).toBe('/notes/n1')
    expect(noteRoute('n1', ['notes'])).toBe('/notes/n1')
  })
})
