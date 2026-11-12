// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readDuration, toWholeMinutes, type DurationReading } from './durationInput'

const M = 60_000
const H = 60 * M
const ok = (ms: number): DurationReading => ({ kind: 'ok', ms })
const bad = (problem: string) => ({ kind: 'invalid', problem })

// [typed, what it is read as]
const TABLE: [string, DurationReading | ReturnType<typeof bad>][] = [
  // clock style
  ['1:30', ok(90 * M)],
  ['0:45', ok(45 * M)],
  ['10:00', ok(10 * H)],
  [':30', ok(30 * M)],
  ['1:30:15', ok(90 * M + 15_000)],
  ['1:75', bad('clockMinutes')],
  ['1:30:75', bad('clockMinutes')],
  ['1:5', bad('clockDigits')],
  ['1:300', bad('clockDigits')],
  // decimal hours, either separator
  ['1.5', ok(90 * M)],
  ['1,5', ok(90 * M)],
  ['.25', ok(15 * M)],
  [',75', ok(45 * M)],
  ['2.', ok(2 * H)],
  ['1,5h', ok(90 * M)],
  ['0.1', ok(6 * M)],
  // unit tokens, spaces and case free
  ['1h', ok(H)],
  ['1h30m', ok(90 * M)],
  ['1h 30m', ok(90 * M)],
  ['1H 30M', ok(90 * M)],
  ['90m', ok(90 * M)],
  ['45min', ok(45 * M)],
  ['2 hrs', ok(2 * H)],
  ['1 hour 15 minutes', ok(75 * M)],
  ['2 Std 15 Min', ok(135 * M)],
  ['1 Stunde', ok(H)],
  ['30m 1h', ok(90 * M)],
  ['1h 0m 30s', ok(H + 30_000)],
  // a number without a unit after one is in the next smaller unit
  ['1h30', ok(90 * M)],
  ['1h 30', ok(90 * M)],
  ['2m30', ok(2 * M + 30_000)],
  // a lone number is hours
  ['2', ok(2 * H)],
  ['0', ok(0)],
  ['  3  ', ok(3 * H)],
  // refused, not guessed
  ['', { kind: 'empty' }],
  ['   ', { kind: 'empty' }],
  ['-1h', bad('negative')],
  ['-0:30', bad('negative')],
  ['25h', bad('tooLong')],
  ['24:01', bad('tooLong')],
  ['1 30', bad('unreadable')],
  ['1h 2h', bad('unreadable')],
  ['1s30', bad('unreadable')],
  ['30 1h', bad('unreadable')],
  ['1x', bad('unreadable')],
  ['soon', bad('unreadable')],
  ['1h x', bad('unreadable')],
  ['1..5', bad('unreadable')],
  ['h', bad('unreadable')],
]

describe('readDuration', () => {
  it.each(TABLE)('reads %j', (typed, expected) => {
    expect(readDuration(typed)).toEqual(expected)
  })

  it('takes a lone number as minutes when asked to', () => {
    expect(readDuration('90', { bareNumber: 'minutes' })).toEqual(ok(90 * M))
    expect(readDuration('1h30', { bareNumber: 'minutes' })).toEqual(ok(90 * M))
  })

  it('takes a longer limit when given one, and exactly the limit', () => {
    expect(readDuration('24h')).toEqual(ok(24 * H))
    expect(readDuration('30h', { maxMs: 48 * H })).toEqual(ok(30 * H))
  })
})

describe('toWholeMinutes', () => {
  it('rounds to the nearest minute', () => {
    expect(toWholeMinutes(90 * M + 29_999)).toBe(90 * M)
    expect(toWholeMinutes(90 * M + 30_000)).toBe(91 * M)
    expect(toWholeMinutes(20_000)).toBe(0)
  })
})
