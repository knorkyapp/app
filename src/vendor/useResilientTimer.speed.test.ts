import { describe, it, expect, vi, afterEach } from 'vitest'
import { calcDuration } from './useResilientTimer.js'

describe('calcDuration speed', () => {
  afterEach(() => vi.restoreAllMocks())

  it('counts up at full speed by default', () => {
    vi.spyOn(Date, 'now').mockReturnValue(10_000)
    // start 4s ago, no banked duration
    expect(calcDuration(6_000, 0, true)).toBe(4_000)
  })

  it('halves elapsed when speed is 0.5 and adds banked duration', () => {
    vi.spyOn(Date, 'now').mockReturnValue(10_000)
    // 4s elapsed * 0.5 = 2s, plus 5s already banked = 7s
    expect(calcDuration(6_000, 5_000, true, 0.5)).toBe(7_000)
  })

  it('does not apply speed to countdowns', () => {
    vi.spyOn(Date, 'now').mockReturnValue(10_000)
    // countdown: remaining = duration - elapsed, unaffected by speed
    expect(calcDuration(6_000, 10_000, false, 0.5)).toBe(6_000)
  })
})
