// @vitest-environment node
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
  taskCount: 4,
}

describe('planRules', () => {
  it('allows everything without limits', () => {
    const rules = planRules(NO_LIMITS, items)
    expect(rules.unlimited).toBe(true)
    expect(rules.workspaceEditable('w-new')).toBe(true)
    expect(rules.refuseCreate('workspace')).toBeNull()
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
    expect(rules.refuseCreate('workspace')).toBe('workspace')
    expect(rules.refuseCreate('client', { workspaceId: 'w-old' })).toBe('client')
    expect(rules.refuseCreate('project', { workspaceId: 'w-old', clientId: 'c-old' })).toBe(
      'project',
    )

    const roomy = planRules({ workspaces: 3, clients: 1, projects: 5, tasks: null }, items)
    expect(roomy.refuseCreate('workspace')).toBeNull()
    expect(roomy.refuseCreate('project', { workspaceId: 'w-old', clientId: 'c-old' })).toBeNull()
    expect(roomy.refuseCreate('project', { workspaceId: 'w-old', clientId: null })).toBeNull()
  })

  it('names the read-only parent, not the limit, when there is room', () => {
    const roomy = planRules({ workspaces: 3, clients: 1, projects: 5, tasks: null }, items)
    // the client is outside the editable set, so nothing new goes under it
    expect(roomy.refuseCreate('project', { workspaceId: 'w-old', clientId: 'c-new' })).toBe(
      'read-only',
    )
    // room for more clients and projects, but only the oldest workspace is editable
    const oneWorkspace = planRules({ workspaces: 1, clients: 5, projects: 5, tasks: null }, items)
    expect(oneWorkspace.refuseCreate('client', { workspaceId: 'w-new' })).toBe('read-only')
    expect(oneWorkspace.refuseCreate('project', { workspaceId: 'w-new', clientId: null })).toBe(
      'read-only',
    )
    expect(oneWorkspace.refuseCreate('client', { workspaceId: 'w-old' })).toBeNull()
  })

  it('lets a fresh Free account create its first of each', () => {
    const rules = planRules(FREE, {
      workspaces: [items.workspaces[0]],
      clients: [],
      projects: [],
      taskCount: 0,
    })
    expect(rules.refuseCreate('client', { workspaceId: 'w-old' })).toBeNull()
    expect(rules.refuseCreate('project', { workspaceId: 'w-old', clientId: null })).toBeNull()
  })

  it('holds tasks to their limit, and to their project', () => {
    const tasksOnly = { workspaces: null, clients: null, projects: null, tasks: 4 }
    const rules = planRules(tasksOnly, items)
    expect(rules.unlimited).toBe(false)
    expect(rules.refuseCreate('task', { projectId: 'p1' })).toBe('task')
    const roomy = planRules({ ...FREE, tasks: 10 }, items)
    expect(roomy.refuseCreate('task', { projectId: 'p1' })).toBeNull()
    expect(roomy.refuseCreate('task', { projectId: 'c-new:no-project' })).toBe('read-only')
  })

  it("judges a client's default project by its client before it exists", () => {
    const rules = planRules(FREE, { ...items, projects: [items.projects[0]] })
    expect(rules.projectIdEditable('c-old:no-project')).toBe(true)
    expect(rules.projectIdEditable('c-new:no-project')).toBe(false)
    // any other unknown project is the server's to judge
    expect(rules.projectIdEditable('p-unknown')).toBe(true)
  })
})

describe('countItems and overLimit', () => {
  it('does not count default projects', () => {
    expect(countItems(items)).toEqual({ workspace: 2, client: 2, project: 1, task: 4 })
  })

  it('names each kind over its limit', () => {
    expect(overLimit(FREE, countItems(items))).toEqual(['workspace', 'client'])
    expect(overLimit(NO_LIMITS, countItems(items))).toEqual([])
    expect(overLimit({ ...NO_LIMITS, tasks: 3 }, countItems(items))).toEqual(['task'])
  })
})
