// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { placeDayWork, readDaySpans, type DayWork } from './importDayTimes'

const MIN = 60_000
const at = (h: number, m = 0, day = 22) => new Date(2026, 3, day, h, m).getTime()
const DATE = '2026-04-22'
const LATER = at(12, 0, 30)

const work = (taskKey: string, minutes: number, clientKey = 'p1', date = DATE): DayWork => ({
  taskKey,
  clientKey,
  date,
  ms: minutes * MIN,
})
const project = (days: Record<string, Record<string, unknown>>) => [{ project: days, tag: {} }]

/** "task hh:mm-hh:mm" per entry, local time. */
function shown(items: DayWork[], stores: unknown[], now = LATER): string[] {
  const clock = (iso: string) => {
    const d = new Date(iso)
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  return placeDayWork(items, readDaySpans(stores), now).map(
    (e) => `${e.taskKey} ${clock(e.startTime)}-${clock(e.endTime)}`,
  )
}

describe('placeDayWork', () => {
  it('puts the tasks of a day one after another from its real start', () => {
    const stores = project({ p1: { [DATE]: { s: at(10, 30), e: at(16) } } })
    expect(shown([work('a', 60), work('b', 120)], stores)).toEqual([
      'a 10:30-11:30',
      'b 11:30-13:30',
    ])
  })

  it('starts at 09:00 when the backup has no hours, still one after another', () => {
    expect(shown([work('a', 60), work('b', 120)], [])).toEqual(['a 09:00-10:00', 'b 10:00-12:00'])
  })

  it('starts each client at its own hours, earliest first', () => {
    const stores = project({
      p1: { [DATE]: { s: at(14), e: at(17) } },
      p2: { [DATE]: { s: at(8), e: at(10) } },
    })
    expect(shown([work('a', 60), work('b', 60, 'p2')], stores)).toEqual([
      'b 08:00-09:00',
      'a 14:00-15:00',
    ])
  })

  it('moves a client earlier when its work would run past the day’s end', () => {
    const stores = project({
      p1: { [DATE]: { s: at(8), e: at(12) } },
      p2: { [DATE]: { s: at(11), e: at(12) } },
    })
    expect(shown([work('a', 60), work('b', 120, 'p2')], stores)).toEqual([
      'a 08:00-09:00',
      'b 10:00-12:00',
    ])
  })

  it('keeps the real start when more was worked than the hours hold', () => {
    const stores = project({ p1: { [DATE]: { s: at(14), e: at(15) } } })
    expect(shown([work('a', 180)], stores)).toEqual(['a 14:00-17:00'])
  })

  it('never runs past midnight', () => {
    const stores = project({ p1: { [DATE]: { s: at(23), e: at(1, 0, 23) } } })
    expect(shown([work('a', 120)], stores)).toEqual(['a 22:00-00:00'])
  })

  it('never runs past the present today', () => {
    const stores = project({ p1: { [DATE]: { s: at(11), e: at(12) } } })
    expect(shown([work('a', 120)], stores, at(12, 30))).toEqual(['a 10:30-12:30'])
  })

  it('reads the earliest start and latest end over all stores and tags', () => {
    const stores = [
      { tag: { TODAY: { [DATE]: { s: at(9, 30), e: at(11) } } } },
      { project: { p1: { [DATE]: { s: at(13), e: at(15) } } } },
      { project: { p1: { [DATE]: { s: at(12), e: at(14) } } } },
      undefined,
    ]
    expect(shown([work('a', 60)], stores)).toEqual(['a 12:00-13:00'])
    expect(shown([work('x', 60, 'other')], stores)).toEqual(['x 09:30-10:30'])
  })

  it.each([
    ['a start on another day', { s: at(10, 0, 21), e: at(12) }],
    ['an end before the start', { s: at(12), e: at(10) }],
    ['no end', { s: at(12) }],
    ['text', { s: '10:00', e: '12:00' }],
    ['nothing', null],
  ])('ignores hours that are %s', (_, span) => {
    expect(shown([work('a', 60)], project({ p1: { [DATE]: span } }))).toEqual(['a 09:00-10:00'])
  })
})
