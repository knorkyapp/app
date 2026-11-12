// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { truncateWithTail } from './useMiddleEllipsis'

// fake measurer: every character (incl. the ellipsis) is 1 unit wide
const measure = (s: string) => s.length

describe('truncateWithTail', () => {
  it('returns the full text when it fits', () => {
    expect(truncateWithTail('Long task name one', 100, measure)).toBe('Long task name one')
  })

  it('keeps the start + ellipsis + last 7 characters when it does not fit', () => {
    // "Long task name one" (18 chars), max 14: suffix = "…ame one" (8), start fits 6
    expect(truncateWithTail('Long task name one', 14, measure)).toBe('Long t…ame one')
    // the last 7 chars are always preserved
    expect(truncateWithTail('Long task name one', 14, measure).slice(-7)).toBe('ame one')
  })

  it('shrinks the start further at a tighter width, still keeping the last 7', () => {
    const out = truncateWithTail('Long task name one', 10, measure)
    expect(out).toBe('Lo…ame one')
    expect(out.slice(-7)).toBe('ame one')
  })

  it('does not truncate very short strings', () => {
    expect(truncateWithTail('Hi', 1, measure)).toBe('Hi')
  })
})
