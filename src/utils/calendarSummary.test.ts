// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { summarizeRange, type SpanOwner, type WorkedSpan } from './calendarSummary'

const H = 3_600_000
const at = (day: number, h: number) => new Date(2026, 9, day, h).getTime()
const week = { fromMs: at(26, 0), toMs: at(26, 0) + 7 * 24 * H }
const owners: Record<string, SpanOwner> = {
  web: { projectId: 'p-web', rateCents: 8000, currency: 'EUR' },
  shop: { projectId: 'p-shop', rateCents: 5000, currency: 'EUR' },
  us: { projectId: 'p-us', rateCents: 10000, currency: 'USD' },
  own: { projectId: 'p-own', rateCents: 0, currency: null },
}
const span = (taskId: string, startMs: number, hours: number): WorkedSpan => ({
  taskId,
  startMs,
  ms: hours * H,
})
const summarize = (spans: WorkedSpan[]) => summarizeRange(spans, week, (id) => owners[id])

describe('summarizeRange', () => {
  it('adds up only what started in the range', () => {
    const s = summarize([
      span('web', at(25, 9), 3),
      span('web', at(26, 9), 2),
      span('web', at(2 + 31, 9), 1),
    ])
    expect(s.ms).toBe(2 * H)
  })

  it('splits the time over the projects, longest first', () => {
    const s = summarize([
      span('shop', at(26, 9), 1),
      span('web', at(27, 9), 2),
      span('web', at(28, 9), 1),
    ])
    expect(s.projects).toEqual([
      { projectId: 'p-web', ms: 3 * H },
      { projectId: 'p-shop', ms: 1 * H },
    ])
  })

  it('earns per currency, and nothing for work without a rate', () => {
    const s = summarize([
      span('web', at(26, 9), 2), // 160 EUR
      span('shop', at(27, 9), 1), // 50 EUR
      span('us', at(28, 9), 1), // 100 USD
      span('own', at(29, 9), 4),
    ])
    expect(s.earned).toEqual([
      { currency: 'EUR', cents: 21000 },
      { currency: 'USD', cents: 10000 },
    ])
    expect(s.ms).toBe(8 * H)
  })

  it('counts time whose task is gone, without a project or money', () => {
    const s = summarize([span('gone', at(26, 9), 1)])
    expect(s).toEqual({ ms: H, projects: [], earned: [] })
  })
})
