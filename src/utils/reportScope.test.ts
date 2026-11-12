// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Client, Project } from '@/domain/types'
import {
  ALL_ID,
  ALL_SCOPE,
  pickScope,
  type ReportScope,
  clientScope,
  normalizeScope,
  projectInScope,
  scopeFromQuery,
  scopeOfView,
  scopeToQuery,
} from './reportScope'

const project = (id: string, workspaceId: string, clientId: string | null): Project => ({
  id,
  workspaceId,
  clientId,
  name: id,
  color: '#888',
  hourlyRateCents: null,
  defaultTaskType: 'timed',
  archived: false,
  createdAt: '',
  updatedAt: '',
  deletedAt: null,
})
const client = (id: string, workspaceId: string) => ({ id, workspaceId }) as Client

describe('scopeFromQuery / scopeToQuery', () => {
  it('reads the first value of each key and ignores the rest', () => {
    const scope = scopeFromQuery({ client: 'c1', project: ['p1', 'p2'], x: 'y' })
    expect(scope).toEqual({ workspaceId: null, clientId: 'c1', projectId: 'p1' })
    expect(scopeToQuery(scope)).toEqual({ client: 'c1', project: 'p1' })
  })

  it('writes nothing for "All"', () => {
    expect(scopeToQuery(ALL_SCOPE)).toEqual({})
    expect(scopeFromQuery({})).toEqual(ALL_SCOPE)
  })

  it('treats an empty value as "All"', () => {
    expect(scopeFromQuery({ client: '', workspace: [null] })).toEqual(ALL_SCOPE)
  })

  it('clientScope names only the client', () => {
    expect(clientScope('c1')).toEqual({ workspaceId: null, clientId: 'c1', projectId: null })
    expect(clientScope(null)).toEqual(ALL_SCOPE)
  })
})

describe('projectInScope', () => {
  const p = project('p1', 'w1', 'c1')
  const loose = project('p2', 'w1', null)

  it('matches each box against the project', () => {
    expect(projectInScope({ ...ALL_SCOPE, workspaceId: 'w1' }, p)).toBe(true)
    expect(projectInScope({ ...ALL_SCOPE, workspaceId: 'w2' }, p)).toBe(false)
    expect(projectInScope({ ...ALL_SCOPE, clientId: 'c1' }, p)).toBe(true)
    expect(projectInScope({ ...ALL_SCOPE, clientId: 'c2' }, p)).toBe(false)
    expect(projectInScope({ ...ALL_SCOPE, projectId: 'p1' }, p)).toBe(true)
    expect(projectInScope({ ...ALL_SCOPE, projectId: 'p9' }, p)).toBe(false)
  })

  it('keeps a project without a client out of any client', () => {
    expect(projectInScope({ ...ALL_SCOPE, clientId: 'c1' }, loose)).toBe(false)
    expect(projectInScope({ ...ALL_SCOPE, workspaceId: 'w1' }, loose)).toBe(true)
  })

  it('counts an unknown project only under "All"', () => {
    expect(projectInScope(ALL_SCOPE, undefined)).toBe(true)
    expect(projectInScope({ ...ALL_SCOPE, workspaceId: 'w1' }, undefined)).toBe(false)
  })
})

describe('normalizeScope', () => {
  const projects = new Map([
    ['p2', project('p2', 'w2', 'c2')],
    ['p3', project('p3', 'w1', null)],
  ])
  const clients = new Map([
    ['c1', client('c1', 'w1')],
    ['c2', client('c2', 'w2')],
  ])

  it("lets the project's own client and workspace win", () => {
    expect(
      normalizeScope({ workspaceId: 'w1', clientId: 'c1', projectId: 'p2' }, projects, clients),
    ).toEqual({ workspaceId: 'w2', clientId: 'c2', projectId: 'p2' })
  })

  it('clears the client for a project without one', () => {
    expect(
      normalizeScope({ ...ALL_SCOPE, clientId: 'c1', projectId: 'p3' }, projects, clients),
    ).toEqual({
      workspaceId: 'w1',
      clientId: null,
      projectId: 'p3',
    })
  })

  it("lets a client's workspace win over another workspace", () => {
    expect(
      normalizeScope({ ...ALL_SCOPE, workspaceId: 'w1', clientId: 'c2' }, projects, clients),
    ).toEqual({
      workspaceId: 'w2',
      clientId: 'c2',
      projectId: null,
    })
  })

  it('keeps ids it cannot find yet', () => {
    const scope = { workspaceId: 'w9', clientId: 'c9', projectId: 'p9' }
    expect(normalizeScope(scope, projects, clients)).toEqual(scope)
  })
})

describe('scopeOfView', () => {
  const view = { selectedClientId: null, selectedProjectId: 'all', selectedLooseProjectId: null }

  it('names the open client and its project tab', () => {
    expect(scopeOfView({ ...view, selectedClientId: 'c1' })).toEqual(clientScope('c1'))
    expect(scopeOfView({ ...view, selectedClientId: 'c1', selectedProjectId: 'p1' })).toEqual({
      workspaceId: null,
      clientId: 'c1',
      projectId: 'p1',
    })
  })

  it('names a project without a client', () => {
    expect(scopeOfView({ ...view, selectedLooseProjectId: 'p9' })).toEqual({
      ...ALL_SCOPE,
      projectId: 'p9',
    })
  })

  it('is everything when nothing is open', () => {
    expect(scopeOfView(view)).toEqual(ALL_SCOPE)
  })
})

describe('pickScope', () => {
  const projects = new Map([
    ['p1', project('p1', 'w1', 'c1')],
    ['p2', project('p2', 'w2', 'c2')],
    ['p3', project('p3', 'w1', null)],
  ])
  const clients = new Map([
    ['c1', client('c1', 'w1')],
    ['c2', client('c2', 'w2')],
  ])
  const pick = (current: ReportScope, box: 'workspace' | 'client' | 'project', id: string) =>
    pickScope(current, box, id, projects, clients)

  it("moves to a client's workspace and drops a project of another client", () => {
    expect(pick({ workspaceId: 'w1', clientId: 'c1', projectId: 'p1' }, 'client', 'c2')).toEqual({
      workspaceId: 'w2',
      clientId: 'c2',
      projectId: null,
    })
  })

  it('drops a client and project that are not in the new workspace', () => {
    expect(pick({ workspaceId: 'w1', clientId: 'c1', projectId: 'p1' }, 'workspace', 'w2')).toEqual(
      {
        workspaceId: 'w2',
        clientId: null,
        projectId: null,
      },
    )
  })

  it('keeps a client that is in the new workspace', () => {
    expect(pick({ ...ALL_SCOPE, clientId: 'c1' }, 'workspace', 'w1')).toEqual({
      workspaceId: 'w1',
      clientId: 'c1',
      projectId: null,
    })
  })

  it("takes a project's client and workspace, none for a project without a client", () => {
    expect(pick(ALL_SCOPE, 'project', 'p2')).toEqual({
      workspaceId: 'w2',
      clientId: 'c2',
      projectId: 'p2',
    })
    expect(pick({ ...ALL_SCOPE, clientId: 'c1' }, 'project', 'p3')).toEqual({
      workspaceId: 'w1',
      clientId: null,
      projectId: 'p3',
    })
  })

  it('"All" clears that box and the ones below it', () => {
    const full = { workspaceId: 'w1', clientId: 'c1', projectId: 'p1' }
    expect(pick(full, 'workspace', ALL_ID)).toEqual(ALL_SCOPE)
    expect(pick(full, 'client', ALL_ID)).toEqual({ ...ALL_SCOPE, workspaceId: 'w1' })
    expect(pick(full, 'project', ALL_ID)).toEqual({ ...full, projectId: null })
  })
})
