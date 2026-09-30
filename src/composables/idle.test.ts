import { describe, it, expect } from 'vitest'
import { shouldPrompt, formatAway, mergeAway } from './idle'

describe('shouldPrompt', () => {
  it('true only when away >= threshold', () => {
    expect(shouldPrompt(299, 5)).toBe(false) // 4m59s < 5m
    expect(shouldPrompt(300, 5)).toBe(true) // exactly 5m
    expect(shouldPrompt(600, 5)).toBe(true)
  })
})

describe('formatAway', () => {
  it('renders minutes', () => {
    expect(formatAway(300)).toBe('5 minutes')
    expect(formatAway(90)).toBe('2 minutes') // rounded
    expect(formatAway(59)).toBe('1 minute')
  })
})

describe('mergeAway', () => {
  const at = (iso: string, awaySeconds: number) => ({ idleStartIso: iso, awaySeconds })

  it('adds the away totals and rolls back to the earliest start', () => {
    const merged = mergeAway(
      at('2026-08-26T23:00:00.000Z', 4 * 3600), // 23:00 -> 03:00
      at('2026-08-27T03:01:00.000Z', 5 * 60), // 03:01 -> 03:06
    )
    expect(merged.idleStartIso).toBe('2026-08-26T23:00:00.000Z')
    expect(merged.awaySeconds).toBe(4 * 3600 + 5 * 60)
  })

  it('keeps the earliest start even when the episodes arrive out of order', () => {
    const merged = mergeAway(
      at('2026-08-27T03:01:00.000Z', 300),
      at('2026-08-26T23:00:00.000Z', 600),
    )
    expect(merged.idleStartIso).toBe('2026-08-26T23:00:00.000Z')
    expect(merged.awaySeconds).toBe(900)
  })
})
