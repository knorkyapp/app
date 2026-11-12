// @vitest-environment node
import { describe, it, expect } from 'vitest'
import {
  isoToLocalInput,
  localInputToIso,
  formatDate,
  formatRelativeDate,
  formatRelativeTime,
  relativeBucket,
  coarseBucket,
  monthsAgo,
} from './datetime'

describe('datetime helpers', () => {
  it('round-trips local-input ↔ ISO (timezone-independent)', () => {
    const local = '2026-06-04T08:30'
    const iso = localInputToIso(local)
    expect(iso).toMatch(/Z$/) // ISO UTC
    expect(isoToLocalInput(iso)).toBe(local) // back to the same local wall-clock string
  })

  it('isoToLocalInput yields a minute-precision local string', () => {
    const out = isoToLocalInput('2026-06-04T08:30:00.000Z')
    expect(out).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/)
  })

  it('formatDate defaults to ISO 8601 and supports eu/us', () => {
    expect(formatDate('2026-06-09T08:30')).toBe('2026-06-09') // default ISO
    expect(formatDate('2026-06-09T08:30', 'iso')).toBe('2026-06-09')
    expect(formatDate('2026-06-09T08:30', 'eu')).toBe('09.06.2026')
    expect(formatDate('2026-06-09T08:30', 'us')).toBe('06/09/2026')
  })

  it('formatDate auto follows the language', () => {
    expect(formatDate('2026-10-30T08:30', 'auto', 'de')).toBe('30.10.2026')
    expect(formatDate('2026-10-30T08:30', 'auto', 'en')).toBe('10/30/2026')
  })

  it('formatRelativeDate gives locale-aware relative days (calendar-based)', () => {
    const now = new Date(2026, 6, 7, 10, 0, 0) // 2026-07-07 local
    const at = (y: number, m: number, d: number) => new Date(y, m, d, 9, 0, 0).toISOString()
    expect(formatRelativeDate(at(2026, 6, 7), 'en', now)).toBe('today')
    expect(formatRelativeDate(at(2026, 6, 6), 'en', now)).toBe('yesterday')
    expect(formatRelativeDate(at(2026, 6, 4), 'en', now)).toBe('3 days ago')
    expect(formatRelativeDate(at(2026, 5, 23), 'en', now)).toBe('2 weeks ago')
    expect(formatRelativeDate(at(2026, 3, 7), 'en', now)).toBe('3 months ago')
    // German locale
    expect(formatRelativeDate(at(2026, 6, 6), 'de', now)).toBe('gestern')
    expect(formatRelativeDate(at(2026, 6, 4), 'de', now)).toBe('vor 3 Tagen')
  })

  it('relativeBucket groups dates into coarse, ordered buckets', () => {
    const now = new Date(2026, 6, 7, 10, 0, 0)
    const at = (y: number, m: number, d: number) => new Date(y, m, d, 9, 0, 0).toISOString()

    expect(relativeBucket(at(2026, 6, 7), 'en', now)).toMatchObject({ label: 'today', order: 0 })
    expect(relativeBucket(at(2026, 6, 6), 'en', now)).toMatchObject({
      label: 'yesterday',
      order: 1,
    })
    // 2..6 days ago collapse into one "this week" bucket
    expect(relativeBucket(at(2026, 6, 3), 'en', now).key).toBe('w0')
    expect(relativeBucket(at(2026, 6, 5), 'en', now).key).toBe('w0')
    // week + month + de labels
    expect(relativeBucket(at(2026, 5, 23), 'en', now).label).toBe('2 weeks ago')
    expect(relativeBucket(at(2026, 3, 7), 'en', now).label).toBe('3 months ago')
    expect(relativeBucket(at(2026, 5, 23), 'de', now).label).toBe('vor 2 Wochen')
  })

  it('coarseBucket collapses dates into four broad, ordered buckets', () => {
    const now = new Date(2026, 6, 7, 10, 0, 0) // 2026-07-07 local
    const at = (y: number, m: number, d: number) => new Date(y, m, d, 9, 0, 0).toISOString()

    expect(coarseBucket(at(2026, 6, 7), now)).toMatchObject({
      key: 'today',
      order: 0,
      labelKey: 'tasks.doneBucket.today',
    })
    // yesterday and up to 6 days ago collapse into "this week"
    expect(coarseBucket(at(2026, 6, 6), now)).toMatchObject({ key: 'week', order: 1 })
    expect(coarseBucket(at(2026, 6, 2), now)).toMatchObject({ key: 'week', order: 1 }) // 5 days ago
    // 7..30 days ago -> "this month"
    expect(coarseBucket(at(2026, 5, 30), now)).toMatchObject({ key: 'month', order: 2 }) // 7 days (boundary)
    expect(coarseBucket(at(2026, 5, 20), now)).toMatchObject({ key: 'month', order: 2 }) // ~17 days
    // more than a month ago -> "older"
    expect(coarseBucket(at(2026, 4, 7), now)).toMatchObject({
      key: 'older',
      order: 3,
      labelKey: 'tasks.doneBucket.older',
    })
  })
})

describe('monthsAgo', () => {
  it('walks back whole calendar months', () => {
    const d = monthsAgo(2, new Date(2026, 7, 4)) // 4 Aug 2026
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 5, 4]) // 4 Jun 2026
  })

  it('crosses a year boundary', () => {
    const d = monthsAgo(2, new Date(2026, 0, 15)) // 15 Jan 2026
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2025, 10, 15]) // 15 Nov 2025
  })

  it('clamps to the end of a shorter month', () => {
    const d = monthsAgo(1, new Date(2026, 2, 31)) // 31 Mar 2026
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2026, 1, 28]) // 28 Feb 2026
  })

  it('clamps to 29 February in a leap year', () => {
    const d = monthsAgo(1, new Date(2024, 2, 31)) // 31 Mar 2024
    expect([d.getFullYear(), d.getMonth(), d.getDate()]).toEqual([2024, 1, 29]) // 29 Feb 2024
  })

  it('preserves the time of day so a same-day comparison is exact', () => {
    const d = monthsAgo(1, new Date(2026, 7, 4, 13, 45, 30, 250))
    expect([d.getHours(), d.getMinutes(), d.getSeconds(), d.getMilliseconds()]).toEqual([
      13, 45, 30, 250,
    ])
  })
})

describe('formatRelativeTime', () => {
  const now = new Date('2026-09-29T12:00:00.000Z')

  it.each([
    ['2026-09-29T11:59:30.000Z', 'en', 'now'],
    ['2026-09-29T11:55:00.000Z', 'en', '5 minutes ago'],
    ['2026-09-29T09:00:00.000Z', 'en', '3 hours ago'],
    ['2026-09-29T11:55:00.000Z', 'de', 'vor 5 Minuten'],
  ])('%s in %s reads %s', (iso, locale, text) => {
    expect(formatRelativeTime(iso, locale, now)).toBe(text)
  })

  it('falls back to calendar days past a day', () => {
    const iso = '2026-09-26T12:00:00.000Z'
    expect(formatRelativeTime(iso, 'en', now)).toBe(formatRelativeDate(iso, 'en', now))
  })
})
