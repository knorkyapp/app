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

  it.each([
    ['fixed dates', { from: '2026-11-01', to: '2026-11-14' }],
    ['zero days', { lastDays: 0 }],
    ['part of a day', { lastDays: 1.5 }],
  ])('refuses a range of %s', (_, range) => {
    const check = validateSpec(metric(range))
    expect(check.ok).toBe(false)
    if (check.ok) return
    expect(check.issues.map((i) => i.path).some((p) => p.includes('/source/range'))).toBe(true)
  })

  it('refuses a root that names no element', () => {
    const check = validateSpec({ root: 'x', elements: {} })
    expect(check.ok).toBe(false)
  })
})
