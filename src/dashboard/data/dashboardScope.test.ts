// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Client, Project, Task, TimeEntry, Workspace } from '@/domain/types'
import { buildMetaIndex } from '@/utils/report/meta'
import { ALL_SCOPE } from '@/utils/reportScope'
import { filterByScope } from './dashboardScope'

const ws = (id: string) => ({ id, name: id }) as Workspace
const client = (id: string, workspaceId: string) =>
  ({ id, workspaceId, name: id, archived: false, deletedAt: null }) as Client
const project = (id: string, workspaceId: string, clientId: string | null) =>
  ({ id, workspaceId, clientId, name: id, archived: false, deletedAt: null }) as Project
const task = (id: string, projectId: string) =>
  ({ id, projectId, title: id, tagIds: [], billable: true, deletedAt: null }) as unknown as Task
const entry = (id: string, taskId: string) => ({ id, taskId }) as TimeEntry

// Home: Acme (Website); Work: Globex (Intranet), and Internal with no client
const index = buildMetaIndex({
  workspaces: [ws('home'), ws('work')],
  clients: [client('acme', 'home'), client('globex', 'work')],
  projects: [
    project('website', 'home', 'acme'),
    project('intranet', 'work', 'globex'),
    project('internal', 'work', null),
  ],
  tasks: [task('t1', 'website'), task('t2', 'intranet'), task('t3', 'internal')],
  tags: [],
  taskLinks: [],
})
const entries = [entry('e1', 't1'), entry('e2', 't2'), entry('e3', 't3'), entry('gone', 'deleted')]
const ids = (scope: Partial<typeof ALL_SCOPE>) =>
  filterByScope(entries, { ...ALL_SCOPE, ...scope }, index).map((e) => e.id)

describe('the dashboard filter', () => {
  it('keeps every entry under "All", one that cannot be placed too', () => {
    expect(ids({})).toEqual(['e1', 'e2', 'e3', 'gone'])
  })

  it('narrows to a workspace, a client or a project, as Reports does', () => {
    expect(ids({ workspaceId: 'work' })).toEqual(['e2', 'e3'])
    expect(ids({ workspaceId: 'work', clientId: 'globex' })).toEqual(['e2'])
    expect(ids({ projectId: 'website' })).toEqual(['e1'])
  })
})
