// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { scopeToClient } from './scopeToClient'
import { validateSpec, type WidgetSpec } from './validateSpec'

const source = (filter?: Record<string, unknown>) => ({
  kind: 'report',
  range: 'thisMonth',
  ...(filter ? { filter } : {}),
  groupBy: ['task'],
})

const spec: WidgetSpec = {
  root: 'row',
  elements: {
    row: { type: 'Row', props: {}, children: ['table', 'metric', 'goal'] },
    table: {
      type: 'Table',
      props: {
        label: 'Longest',
        measure: 'hours',
        limit: 10,
        source: source({
          clientIds: ['a', 'b'],
          projectIds: ['p'],
          tagIds: ['t'],
          hasIssue: false,
        }),
      },
    },
    metric: { type: 'Metric', props: { label: 'Hours', measure: 'hours', source: source() } },
    goal: { type: 'GoalCard', props: { clientId: 'a', variant: 'compact' } },
  },
}

describe('scopeToClient', () => {
  it('swaps the named clients for the page client and drops the project filter', () => {
    const scoped = scopeToClient(spec, 'c')
    expect(scoped.elements.table.props.source).toEqual(
      source({ clientIds: ['c'], tagIds: ['t'], hasIssue: false }),
    )
  })

  it('adds the client to a widget that named none', () => {
    expect(scopeToClient(spec, 'c').elements.metric.props.source).toEqual(
      source({ clientIds: ['c'] }),
    )
  })

  it('points a goal card at the page client', () => {
    expect(scopeToClient(spec, 'c').elements.goal.props.clientId).toBe('c')
  })

  it('leaves the stored spec as it was', () => {
    const before = structuredClone(spec)
    scopeToClient(spec, 'c')
    expect(spec).toEqual(before)
  })

  it('still passes the catalog check', () => {
    expect(validateSpec(scopeToClient(spec, 'c')).ok).toBe(true)
  })
})
