import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import SegmentClock from './SegmentClock.vue'

/** Segments drawn (all 7 per digit) and segments actually lit (`.on`). */
function segments(ms: number) {
  const w = mount(SegmentClock, { props: { ms } })
  return {
    text: w.text(),
    polygons: w.findAll('polygon').length,
    lit: w.findAll('polygon.on').length,
    dots: w.findAll('rect').length,
    litDots: w.findAll('rect.on').length,
  }
}

describe('SegmentClock', () => {
  it('exposes the reading as real text, matching BlinkingClock', () => {
    expect(segments(45_000).text).toBe('45s')
    expect(segments(3 * 3_600_000 + 7 * 60_000).text).toMatch(/^3[:\s]07$/)
  })

  it('draws all seven segments per digit and lights only the ones the digit needs', () => {
    // "45": two cells → 14 polygons. 4 = f,g,b,c; 5 = a,f,g,c,d.
    const s = segments(45_000)
    expect(s.polygons).toBe(14)
    expect(s.lit).toBe(4 + 5)
  })

  it('draws no unit under a minute — an "s" would light up like a 5', () => {
    // 45 seconds must not become "455": two digit cells only, no colon cell
    const s = segments(45_000)
    expect(s.polygons).toBe(14)
    expect(s.dots).toBe(0)
  })

  it('lights every segment for 8 and only two for 1', () => {
    // 1:08 → digits 1, 0, 8 (plus the colon cell)
    const s = segments(3_600_000 + 8 * 60_000)
    expect(s.polygons).toBe(21)
    expect(s.lit).toBe(2 + 6 + 7)
  })

  it('keeps the colon cell drawn while it blinks, so the width never jitters', () => {
    // the formatter swaps ':' for ' ' about once a second; either way the two
    // dots exist and only their lit state changes
    for (const ms of [3_600_000, 3_600_400, 3_600_800]) {
      const s = segments(ms)
      expect(s.dots).toBe(2)
      expect(s.litDots === 0 || s.litDots === 2).toBe(true)
      expect(s.litDots === 2).toBe(s.text.includes(':'))
    }
  })

  it('renders a zero reading', () => {
    expect(segments(0).text).toBe('0s')
    expect(segments(0).lit).toBe(6) // 0 = six segments, and no unit cell
  })
})
