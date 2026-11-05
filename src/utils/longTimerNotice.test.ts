import { beforeEach, describe, expect, it } from 'vitest'
import type { TimeEntry } from '@/domain/types'
import { settingKey } from '@/config/app'
import {
  isLongTimerHours,
  readNotifiedTimers,
  timersDueForNotice,
  writeNotifiedTimers,
} from './longTimerNotice'

const NOW = Date.parse('2026-11-04T18:00:00.000Z')

function entry(id: string, startTime: string): TimeEntry {
  return { id, startTime } as TimeEntry
}

describe('timersDueForNotice', () => {
  it('finds a timer exactly at the limit, not one a moment before', () => {
    const atLimit = entry('a', '2026-11-04T09:00:00.000Z')
    const justBefore = entry('b', '2026-11-04T09:00:00.001Z')
    expect(timersDueForNotice([atLimit, justBefore], NOW, 9, new Set())).toEqual([atLimit])
  })

  it('skips a timer that already got its message', () => {
    const old = entry('a', '2026-11-01T09:00:00.000Z')
    expect(timersDueForNotice([old], NOW, 9, new Set(['a']))).toEqual([])
  })

  it('uses the chosen number of hours', () => {
    const twoHours = entry('a', '2026-11-04T16:00:00.000Z')
    expect(timersDueForNotice([twoHours], NOW, 2, new Set())).toEqual([twoHours])
    expect(timersDueForNotice([twoHours], NOW, 3, new Set())).toEqual([])
  })
})

describe('isLongTimerHours', () => {
  it('takes only whole hours from 1 up', () => {
    expect(isLongTimerHours(1)).toBe(true)
    expect(isLongTimerHours(24)).toBe(true)
    for (const bad of [0, -1, 1.5, '', '9', null, undefined, Number.NaN]) {
      expect(isLongTimerHours(bad)).toBe(false)
    }
  })
})

describe('the timers that got their message', () => {
  beforeEach(() => localStorage.clear())

  it('survive a restart', () => {
    writeNotifiedTimers(new Set(['a', 'b']))
    expect(readNotifiedTimers()).toEqual(new Set(['a', 'b']))
  })

  it('start empty when nothing usable is stored', () => {
    expect(readNotifiedTimers()).toEqual(new Set())
    localStorage.setItem(settingKey('longTimerNotified'), 'not json')
    expect(readNotifiedTimers()).toEqual(new Set())
    localStorage.setItem(settingKey('longTimerNotified'), '{"a":1}')
    expect(readNotifiedTimers()).toEqual(new Set())
  })
})
