// Reading a duration someone typed: worked time, not a time of day. One
// forgiving field, the way Harvest and Tempo read theirs. What it accepts and
// why is in docs/duration-input.md; the table in durationInput.test.ts holds
// every case.

const MS = { h: 3_600_000, m: 60_000, s: 1000 } as const
type Unit = keyof typeof MS

/** The longest single entry accepted unless a caller says otherwise. */
export const DEFAULT_MAX_MS = 24 * MS.h

export interface ReadOptions {
  /** What a number without a unit means: "2" is 2 hours (the default) or 2 minutes. */
  bareNumber?: 'hours' | 'minutes'
  /** Anything longer is refused rather than taken. */
  maxMs?: number
}

/** Why typed text is not taken. Each one is a message the field shows. */
export type DurationProblem =
  | 'unreadable' // not a duration at all
  | 'negative' // "-1h"
  | 'clockMinutes' // "1:75": a clock's minutes (or seconds) stop at 59
  | 'clockDigits' // "1:5": 1:05 or 1:50? asked, not guessed
  | 'tooLong' // longer than maxMs

export type DurationReading =
  { kind: 'empty' } | { kind: 'ok'; ms: number } | { kind: 'invalid'; problem: DurationProblem }

// Every spelling of a unit, English and German, mapped to the unit it means.
const UNIT_WORDS: Record<string, Unit> = {}
for (const [unit, words] of [
  ['h', 'h hr hrs hour hours std stunde stunden'],
  ['m', 'm min mins minute minutes minuten'],
  ['s', 's sec secs second seconds sek sekunde sekunden'],
] as const) {
  for (const word of words.split(' ')) UNIT_WORDS[word] = unit
}

const NUMBER = String.raw`\d*[.,]\d+|\d+[.,]?`
// one number and its unit word, if any; sticky, so nothing between tokens is skipped
const TOKEN = new RegExp(String.raw`\s*(${NUMBER})\s*([a-zäöü]+)?`, 'y')
const SMALLER: Record<Unit, Unit | null> = { h: 'm', m: 's', s: null }

const num = (text: string): number => Number(text.replace(',', '.'))
const fail = (problem: DurationProblem): DurationReading => ({ kind: 'invalid', problem })

/** "1:30", "0:45", "1:30:15": hours, then minutes (and seconds) of two digits. */
function readClock(s: string): DurationReading | null {
  if (!/^\d*:\d+(?::\d+)?$/.test(s)) return null
  const [h, m, sec] = s.split(':')
  if (m.length !== 2 || (sec !== undefined && sec.length !== 2)) return fail('clockDigits')
  if (Number(m) > 59 || Number(sec ?? 0) > 59) return fail('clockMinutes')
  return { kind: 'ok', ms: Number(h || 0) * MS.h + Number(m) * MS.m + Number(sec ?? 0) * MS.s }
}

/**
 * "1h 30m", "90min", "2 hrs", "1,5h", "1.5", "2": numbers with or without a
 * unit. A number without one after a unit is in the next smaller unit, so
 * "1h30" is 1 h 30 min, never 1 h + 30 h. A lone number takes `bareNumber`.
 */
function readUnits(s: string, bareNumber: 'hours' | 'minutes'): DurationReading {
  const tokens: { value: number; unit: Unit | null }[] = []
  TOKEN.lastIndex = 0
  while (TOKEN.lastIndex < s.length) {
    const match = TOKEN.exec(s)
    if (!match) return fail('unreadable')
    const word = match[2]
    const unit = word === undefined ? null : UNIT_WORDS[word]
    if (unit === undefined) return fail('unreadable')
    tokens.push({ value: num(match[1]), unit })
  }

  const seen = new Set<Unit>()
  let ms = 0
  for (const [i, token] of tokens.entries()) {
    let unit = token.unit
    if (unit === null) {
      const before = tokens[i - 1]?.unit
      if (i === 0 && tokens.length === 1) unit = bareNumber === 'hours' ? 'h' : 'm'
      // a unit-less number counts only right after a unit, and only last
      else if (before && i === tokens.length - 1) unit = SMALLER[before]
      if (!unit) return fail('unreadable')
    }
    if (seen.has(unit)) return fail('unreadable') // "1h 2h": which one?
    seen.add(unit)
    ms += token.value * MS[unit]
  }
  return { kind: 'ok', ms: Math.round(ms) }
}

/** What `text` says as a duration, or what is wrong with it. */
export function readDuration(text: string, opts: ReadOptions = {}): DurationReading {
  const s = text.trim().toLowerCase()
  if (s === '') return { kind: 'empty' }
  if (s.startsWith('-')) return fail('negative')
  const reading = readClock(s) ?? readUnits(s, opts.bareNumber ?? 'hours')
  if (reading.kind === 'ok' && reading.ms > (opts.maxMs ?? DEFAULT_MAX_MS)) return fail('tooLong')
  return reading
}

/** `ms` to the nearest whole minute: what a duration field stores. */
export function toWholeMinutes(ms: number): number {
  return Math.round(ms / MS.m) * MS.m
}
