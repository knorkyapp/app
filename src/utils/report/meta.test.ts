// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { buildMetaIndex } from './meta'
import type { Client, Project, Task, Tag, Workspace } from '@/domain/types'

const ws = { id: 'w1', name: 'WS', currency: 'EUR', hourlyRateCents: 5000 } as Workspace
const client = { id: 'c1', workspaceId: 'w1', name: 'Acme', color: '#aa0000' } as Client
const project = { id: 'p1', workspaceId: 'w1', clientId: 'c1', name: 'Site' } as Project
const task = { id: 't1', projectId: 'p1', title: 'Build', billable: true, tagIds: ['g1'] } as Task
const tag = { id: 'g1', workspaceId: 'w1', name: 'urgent', color: '#ff0000' } as Tag
const projectWithClient = project
const projectWithoutClient = { ...project, clientId: null } as Project

describe('buildMetaIndex', () => {
  it('resolves a task to its whole chain', () => {
    const index = buildMetaIndex({
      workspaces: [ws],
      clients: [client],
      projects: [project],
      tasks: [task],
      tags: [tag],
    })
    const meta = index.of('t1')
    expect(meta?.client?.name).toBe('Acme')
    expect(meta?.project?.name).toBe('Site')
    expect(meta?.workspace?.id).toBe('w1')
    expect(meta?.tags.map((t) => t.name)).toEqual(['urgent'])
    expect(meta?.billable).toBe(true)
  })

  it('returns undefined for an unknown task', () => {
    const index = buildMetaIndex({
      workspaces: [],
      clients: [],
      projects: [],
      tasks: [],
      tags: [],
    })
    expect(index.of('nope')).toBeUndefined()
  })

  it('resolves the linked issue identifier when the task has a task link, null otherwise', () => {
    const linked = { ...task, id: 't1' }
    const unlinked = { ...task, id: 't2' }
    const index = buildMetaIndex({
      workspaces: [ws],
      clients: [client],
      projects: [project],
      tasks: [linked, unlinked],
      tags: [tag],
      taskLinks: [
        {
          id: 'link-1',
          taskId: 't1',
          source: 'linear',
          externalId: 'ext-1',
          identifier: 'ENG-123',
          url: 'https://linear.app/issue/ENG-123',
          linkedAt: '2026-01-01T00:00:00.000Z',
          status: null,
          statusName: null,
        },
      ],
    })
    expect(index.of('t1')?.identifier).toBe('ENG-123')
    expect(index.of('t2')?.identifier).toBeNull()
  })

  it('takes the first link of a task linked in both trackers, as its card does', () => {
    const at = '2026-01-01T00:00:00.000Z'
    const index = buildMetaIndex({
      workspaces: [ws],
      clients: [client],
      projects: [project],
      tasks: [task],
      tags: [tag],
      taskLinks: [
        {
          id: 'link-2',
          taskId: 't1',
          source: 'linear',
          externalId: 'ext-1',
          identifier: 'ENG-123',
          url: 'https://linear.app/issue/ENG-123',
          linkedAt: at,
          status: null,
          statusName: null,
        },
        {
          id: 'link-3',
          taskId: 't1',
          source: 'github',
          externalId: 'acme/web#4',
          identifier: 'acme/web#4',
          url: 'https://github.com/acme/web/issues/4',
          linkedAt: at,
          status: null,
          statusName: null,
        },
      ],
    })
    expect(index.of('t1')?.identifier).toBe('ENG-123')
  })

  it('resolves the identifier as null when no taskLinks source was given at all', () => {
    const index = buildMetaIndex({
      workspaces: [ws],
      clients: [client],
      projects: [project],
      tasks: [task],
      tags: [tag],
    })
    expect(index.of('t1')?.identifier).toBeNull()
  })

  it('does not resolve a task whose project is gone', () => {
    const index = buildMetaIndex({
      workspaces: [ws],
      clients: [client],
      projects: [],
      tasks: [task],
      tags: [],
    })
    expect(index.of(task.id)).toBeUndefined()
  })

  it('does not resolve a task whose project names a client that is gone', () => {
    const index = buildMetaIndex({
      workspaces: [ws],
      clients: [],
      projects: [projectWithClient],
      tasks: [task],
      tags: [],
    })
    expect(index.of(task.id)).toBeUndefined()
  })

  it('does not resolve a task whose workspace is gone', () => {
    const index = buildMetaIndex({
      workspaces: [],
      clients: [client],
      projects: [project],
      tasks: [task],
      tags: [],
    })
    expect(index.of(task.id)).toBeUndefined()
  })

  it('still resolves a task in a project with no client', () => {
    const index = buildMetaIndex({
      workspaces: [ws],
      clients: [],
      projects: [projectWithoutClient],
      tasks: [task],
      tags: [],
    })
    expect(index.of(task.id)?.client).toBeNull()
  })

  it('resolves a project with no client, keeping the workspace', () => {
    const loose = { ...project, clientId: null }
    const index = buildMetaIndex({
      workspaces: [ws],
      clients: [],
      projects: [loose],
      tasks: [task],
      tags: [],
    })
    const meta = index.of('t1')
    expect(meta?.client).toBeNull()
    expect(meta?.workspace?.id).toBe('w1')
  })
})
