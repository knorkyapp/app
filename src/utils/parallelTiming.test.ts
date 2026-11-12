// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { speedFor, liveCreditedMs, type RunningSegment } from './parallelTiming'

describe('speedFor', () => {
  it('is 1 for zero or one running timer', () => {
    expect(speedFor(0)).toBe(1)
    expect(speedFor(1)).toBe(1)
  })
  it('splits equally among concurrent timers', () => {
    expect(speedFor(2)).toBe(0.5)
    expect(speedFor(4)).toBe(0.25)
  })
})

describe('liveCreditedMs', () => {
  const seg = (over: Partial<RunningSegment> = {}): RunningSegment => ({
    bankedMs: 0,
    segmentStartMs: 1_000,
    speed: 1,
    ...over,
  })

  it('adds elapsed * speed to banked', () => {
    // 10s elapsed at half speed = 5s, plus 20s banked = 25s
    expect(liveCreditedMs(seg({ bankedMs: 20_000, speed: 0.5 }), 11_000)).toBe(25_000)
  })
  it('never goes negative if now precedes segment start', () => {
    expect(liveCreditedMs(seg({ segmentStartMs: 5_000 }), 1_000)).toBe(0)
  })
  it('returns banked when now equals segment start', () => {
    expect(liveCreditedMs(seg({ bankedMs: 7_000 }), 1_000)).toBe(7_000)
  })
})
