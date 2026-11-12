// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { shouldPrompt, dayWord, mergeAway, continuesAway, awayEndMs } from './idle'

describe('shouldPrompt', () => {
  it('true only when away >= threshold', () => {
    expect(shouldPrompt(299, 5)).toBe(false) // 4m59s < 5m
    expect(shouldPrompt(300, 5)).toBe(true) // exactly 5m
    expect(shouldPrompt(600, 5)).toBe(true)
  })
})

describe('dayWord', () => {
  // local times: the words follow the user's calendar, not UTC's
  const now = new Date(2026, 9, 10, 11, 10).getTime()

  it('says today and yesterday in the locale', () => {
    expect(dayWord(new Date(2026, 9, 10, 0, 5).getTime(), now, 'en')).toBe('today')
    expect(dayWord(new Date(2026, 9, 9, 23, 30).getTime(), now, 'en')).toBe('yesterday')
    expect(dayWord(new Date(2026, 9, 9, 23, 30).getTime(), now, 'de')).toBe('gestern')
  })

  it('gives a short date further back', () => {
    expect(dayWord(new Date(2026, 9, 5, 9, 0).getTime(), now, 'en')).toBe('Mon, Oct 5')
  })
})

describe('continuesAway', () => {
  const next = { idleStartIso: '2026-10-09T09:13:30.000Z', awaySeconds: 600 }
  const end = awayEndMs({ idleStartIso: '2026-10-09T09:10:00.000Z', awaySeconds: 180 }) // 09:13

  it('takes an absence starting under a minute after the last one ended for the same one', () => {
    expect(continuesAway(end, next)).toBe(true)
    expect(continuesAway(end, { ...next, idleStartIso: '2026-10-09T09:13:00.000Z' })).toBe(true)
  })

  it('takes one starting a minute or more later for a new one', () => {
    expect(continuesAway(end, { ...next, idleStartIso: '2026-10-09T09:14:00.000Z' })).toBe(false)
    expect(continuesAway(end, { ...next, idleStartIso: '2026-10-09T09:12:00.000Z' })).toBe(false)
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
