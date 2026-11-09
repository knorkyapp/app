import { describe, expect, it } from 'vitest'
import { countItems, overLimit, planRules, type PlanItems } from './planRules'
import { NO_LIMITS } from './accountAnswer'

const FREE = { workspaces: 1, clients: 1, projects: 1, tasks: null }

const items: PlanItems = {
  workspaces: [
    { id: 'w-old', createdAt: '2026-01-01T00:00:00.000Z' },
    { id: 'w-new', createdAt: '2026-02-01T00:00:00.000Z' },
  ],
  clients: [
    { id: 'c-old', createdAt: '2026-01-02T00:00:00.000Z', workspaceId: 'w-old' },
    { id: 'c-new', createdAt: '2026-01-03T00:00:00.000Z', workspaceId: 'w-old' },
  ],
  projects: [
    { id: 'p1', createdAt: '2026-01-04T00:00:00.000Z', workspaceId: 'w-old', clientId: 'c-old' },
    {
      id: 'c-old:no-project',
      createdAt: '2026-01-02T00:00:00.000Z',
      workspaceId: 'w-old',
      clientId: 'c-old',
    },
    {
      id: 'c-new:no-project',
      createdAt: '2026-01-03T00:00:00.000Z',
      workspaceId: 'w-old',
      clientId: 'c-new',
    },
  ],
}

describe('planRules', () => {
  it('allows everything without limits', () => {
    const rules = planRules(NO_LIMITS, items)
    expect(rules.unlimited).toBe(true)
    expect(rules.workspaceEditable('w-new')).toBe(true)
    expect(rules.canCreateWorkspace()).toBe(true)
  })

  it('keeps the oldest of each editable and the rest read-only', () => {
    const rules = planRules(FREE, items)
    expect(rules.workspaceEditable('w-old')).toBe(true)
    expect(rules.workspaceEditable('w-new')).toBe(false)
    expect(rules.clientEditable('c-old')).toBe(true)
    expect(rules.clientEditable('c-new')).toBe(false)
    expect(rules.projectEditable('p1', 'c-old')).toBe(true)
  })

  it('makes a default project as editable as its client', () => {
    const rules = planRules(FREE, items)
    expect(rules.projectEditable('c-old:no-project', 'c-old')).toBe(true)
    expect(rules.projectEditable('c-new:no-project', 'c-new')).toBe(false)
  })

  it('refuses a new item past the limit, and one under a read-only parent', () => {
    const rules = planRules(FREE, items)
    expect(rules.canCreateWorkspace()).toBe(false)
    expect(rules.canCreateClient('w-old')).toBe(false)
    expect(rules.canCreateProject('w-old', 'c-old')).toBe(false)

    const roomy = planRules({ workspaces: 3, clients: 1, projects: 5, tasks: null }, items)
    expect(roomy.canCreateWorkspace()).toBe(true)
    expect(roomy.canCreateProject('w-old', 'c-old')).toBe(true)
    expect(roomy.canCreateProject('w-old', null)).toBe(true)
    // the client is outside the editable set, so nothing new goes under it
    expect(roomy.canCreateProject('w-old', 'c-new')).toBe(false)
  })

  it('lets a fresh Free account create its first of each', () => {
    const rules = planRules(FREE, { workspaces: [items.workspaces[0]], clients: [], projects: [] })
    expect(rules.canCreateClient('w-old')).toBe(true)
    expect(rules.canCreateProject('w-old', null)).toBe(true)
  })
})

describe('countItems and overLimit', () => {
  it('does not count default projects', () => {
    expect(countItems(items)).toEqual({ workspace: 2, client: 2, project: 1 })
  })

  it('names each kind over its limit', () => {
    expect(overLimit(FREE, countItems(items))).toEqual(['workspace', 'client'])
    expect(overLimit(NO_LIMITS, countItems(items))).toEqual([])
  })
})
