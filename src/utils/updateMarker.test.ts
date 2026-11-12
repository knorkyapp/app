// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { isFreshUpdateMarker, UPDATE_MARKER_MAX_AGE_SECONDS } from './updateMarker'

const NOW = Date.parse('2026-10-19T12:00:00.000Z')
const ago = (s: number) => new Date(NOW - s * 1000).toISOString()

describe('isFreshUpdateMarker', () => {
  it('skips the prompt for an install that just happened', () => {
    expect(isFreshUpdateMarker(ago(30), NOW)).toBe(true)
    expect(isFreshUpdateMarker(ago(UPDATE_MARKER_MAX_AGE_SECONDS - 1), NOW)).toBe(true)
  })

  it('reads the time format Rust writes (nanoseconds, +00:00)', () => {
    const now = Date.parse('2026-10-19T12:00:00Z')
    expect(isFreshUpdateMarker('2026-10-19T11:59:30.123456789+00:00', now)).toBe(true)
  })

  it('asks after an install ten minutes ago or longer', () => {
    expect(isFreshUpdateMarker(ago(UPDATE_MARKER_MAX_AGE_SECONDS), NOW)).toBe(false)
    expect(isFreshUpdateMarker(ago(3 * 3600), NOW)).toBe(false)
  })

  it('asks when there is no marker, or one it cannot read', () => {
    expect(isFreshUpdateMarker(null, NOW)).toBe(false)
    expect(isFreshUpdateMarker('', NOW)).toBe(false)
    expect(isFreshUpdateMarker('not a time', NOW)).toBe(false)
  })

  it('allows a clock set back by under a minute, not a marker from the future', () => {
    expect(isFreshUpdateMarker(ago(-30), NOW)).toBe(true)
    expect(isFreshUpdateMarker(ago(-3600), NOW)).toBe(false)
  })
})
