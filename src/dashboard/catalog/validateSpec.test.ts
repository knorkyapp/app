// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { validateSpec } from './validateSpec'
import widgets from '../fixtures/widgets.json'
import invalid from '../fixtures/invalid.json'

describe('validateSpec', () => {
  it.each(widgets.map((w) => [w.id, w.spec] as const))('takes the example %s', (_, spec) => {
    const check = validateSpec(spec)
    expect(check.ok ? [] : check.issues).toEqual([])
  })

  it.each(invalid.map((c) => [c.name, c] as const))('refuses %s, at its path', (_, c) => {
    const check = validateSpec(c.spec)
    expect(check.ok).toBe(false)
    if (check.ok) return
    expect(check.issues.map((i) => i.path)).toContain(c.path)
  })

  it('refuses a child that does not exist and an element nobody reaches', () => {
    const goal = { type: 'GoalCard', props: { clientId: 'c', variant: 'full' } }
    const check = validateSpec({
      root: 'row',
      elements: { row: { type: 'Row', props: {}, children: ['a', 'missing'] }, a: goal, b: goal },
    })
    expect(check.ok).toBe(false)
    if (check.ok) return
    expect(check.issues).toEqual([
      { path: '/elements/row/children/1', message: 'no element "missing"' },
      { path: '/elements/b', message: 'not reachable from root' },
    ])
  })

  const metric = (range: unknown) => ({
    root: 'm',
    elements: {
      m: {
        type: 'Metric',
        props: {
          label: 'Hours',
          measure: 'hours',
          source: { kind: 'report', range, groupBy: ['client'] },
        },
      },
    },
  })

  it('takes a rolling "last n days" range', () => {
    const check = validateSpec(metric({ lastDays: 14 }))
    expect(check.ok ? [] : check.issues).toEqual([])
  })

  it('takes a rolling "last n months" range', () => {
    const check = validateSpec(metric({ lastMonths: 6 }))
    expect(check.ok ? [] : check.issues).toEqual([])
  })

  it.each([
    ['fixed dates', { from: '2026-11-01', to: '2026-11-14' }],
    ['zero days', { lastDays: 0 }],
    ['part of a day', { lastDays: 1.5 }],
    ['more than two years of months', { lastMonths: 25 }],
    ['days and months at once', { lastDays: 7, lastMonths: 1 }],
  ])('refuses a range of %s', (_, range) => {
    const check = validateSpec(metric(range))
    expect(check.ok).toBe(false)
    if (check.ok) return
    expect(check.issues.map((i) => i.path).some((p) => p.includes('/source/range'))).toBe(true)
  })

  const table = (props: Record<string, unknown>) => ({
    root: 't',
    elements: {
      t: {
        type: 'Table',
        props: {
          label: 'Longest tasks',
          measure: 'hours',
          source: {
            kind: 'report',
            range: 'thisMonth',
            filter: { hasIssue: false },
            groupBy: ['task'],
          },
          limit: 10,
          ...props,
        },
      },
    },
  })

  it('takes a table of the tasks with no issue, worked on longest', () => {
    const check = validateSpec(table({}))
    expect(check.ok ? [] : check.issues).toEqual([])
  })

  it.each([
    ['no rows', { limit: 0 }],
    ['too many rows', { limit: 51 }],
    ['no label', { label: '' }],
  ])('refuses a table with %s', (_, props) => {
    expect(validateSpec(table(props)).ok).toBe(false)
  })

  it('refuses a table without a limit', () => {
    const spec = table({})
    delete (spec.elements.t.props as Record<string, unknown>).limit
    const check = validateSpec(spec)
    expect(check.ok).toBe(false)
  })

  it('refuses a root that names no element', () => {
    const check = validateSpec({ root: 'x', elements: {} })
    expect(check.ok).toBe(false)
  })
})
