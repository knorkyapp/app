// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Client, Project, Task } from '@/domain/types'
import type { TaskLink } from '@/storage/Repository'
import { paletteItems, type PaletteSource } from './items'

function task(id: string, title: string, over: Partial<Task> = {}): Task {
  return {
    id,
    projectId: 'p1',
    parentId: null,
    title,
    estimateMinutes: null,
    billable: true,
    done: false,
    taskType: 'timed',
    dueDate: null,
    starred: false,
    myDay: null,
    notes: '',
    tagIds: [],
    sortOrder: 0,
    hourlyRateCents: null,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
    ...over,
  }
}

function project(id: string, name: string, clientId: string | null = 'c1'): Project {
  return {
    id,
    workspaceId: 'w',
    clientId,
    name,
    color: '#123456',
    hourlyRateCents: null,
    defaultTaskType: 'timed',
    archived: false,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  } as Project
}

function client(id: string, name: string): Client {
  return { id, workspaceId: 'w', name, color: '#000', icon: '' } as Client
}

function link(taskId: string, identifier: string): TaskLink {
  return { id: `l-${taskId}`, taskId, identifier } as TaskLink
}

const COMMANDS = [
  { id: 'timer.stopAll', label: 'Stop all timers', keys: 'Ctrl+.' },
  { id: 'break.toggle', label: 'Start a break', keys: null },
]

function source(over: Partial<PaletteSource> = {}): PaletteSource {
  const links = new Map<string, TaskLink[]>()
  return {
    tasks: [],
    projects: new Map([['p1', project('p1', 'Website')]]),
    clients: new Map([['c1', client('c1', 'Acme')]]),
    linksFor: (id) => links.get(id) ?? [],
    linkFor: (id) => links.get(id)?.[0] ?? null,
    fieldMatches: new Set(),
    lastWorked: new Map(),
    commands: COMMANDS,
    ...over,
  }
}

describe('paletteItems', () => {
  it('empty_query_lists_recent_open_tasks_then_commands', () => {
    const tasks = [
      ...Array.from({ length: 7 }, (_, i) => task(`t${i}`, `Task ${i}`)),
      task('done', 'Finished', { done: true }),
      task('never', 'Never worked'),
    ]
    const lastWorked = new Map<string, string>([
      ['t0', '2026-01-01T00:00:00Z'],
      ['t1', '2026-01-02T00:00:00Z'],
      ['t2', '2026-01-03T00:00:00Z'],
      ['t3', '2026-01-04T00:00:00Z'],
      ['t4', '2026-01-05T00:00:00Z'],
      ['t5', '2026-01-06T00:00:00Z'],
      ['t6', '2026-01-07T00:00:00Z'],
      ['done', '2026-02-01T00:00:00Z'],
    ])
    const items = paletteItems('  ', source({ tasks, lastWorked }))
    expect(items.map((i) => (i.kind === 'task' ? i.id : i.kind))).toEqual([
      't6',
      't5',
      't4',
      't3',
      't2',
      'command',
      'command',
    ])
    expect(items.slice(5).map((i) => i.id)).toEqual(['timer.stopAll', 'break.toggle'])
  })

  it('a_query_finds_tasks_projects_clients_and_commands_in_that_order', () => {
    const items = paletteItems(
      'a',
      source({
        tasks: [task('t1', 'Banana')],
        projects: new Map([['p1', project('p1', 'Alpha')]]),
        clients: new Map([['c1', client('c1', 'Acme')]]),
        commands: [{ id: 'x', label: 'Start a break', keys: null }],
      }),
    )
    expect(items.map((i) => i.kind)).toEqual(['task', 'project', 'client', 'command'])
    const t = items[0]
    expect(t).toMatchObject({ kind: 'task', context: 'Acme · Alpha', timed: true, done: false })
    expect(items[1]).toMatchObject({ kind: 'project', clientId: 'c1', color: '#123456' })
  })

  it('an_issue_key_finds_its_task', () => {
    const links = new Map([['t1', [link('t1', 'ENG-214')]]])
    const items = paletteItems(
      'eng-214',
      source({
        tasks: [task('t1', 'Fix login'), task('t2', 'Other')],
        linksFor: (id) => links.get(id) ?? [],
        linkFor: (id) => links.get(id)?.[0] ?? null,
        commands: [],
      }),
    )
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ kind: 'task', id: 't1' })
    expect((items[0] as { issue: TaskLink | null }).issue?.identifier).toBe('ENG-214')
  })

  it('a_task_found_by_its_fields_is_listed', () => {
    const items = paletteItems(
      'zzz',
      source({ tasks: [task('t1', 'Plain')], fieldMatches: new Set(['t1']), commands: [] }),
    )
    expect(items.map((i) => i.kind)).toEqual(['task'])
  })

  it('open_tasks_come_before_done_ones', () => {
    const items = paletteItems(
      'job',
      source({
        tasks: [task('d', 'Job done', { done: true }), task('o', 'Job open')],
        commands: [],
      }),
    )
    expect(items.map((i) => i.id)).toEqual(['o', 'd'])
  })

  it('caps_each_kind', () => {
    const tasks = Array.from({ length: 12 }, (_, i) => task(`t${i}`, `x task ${i}`))
    const projects = new Map(
      Array.from({ length: 9 }, (_, i) => [`p${i}`, project(`p${i}`, `x project ${i}`)]),
    )
    const clients = new Map(
      Array.from({ length: 9 }, (_, i) => [`c${i}`, client(`c${i}`, `x client ${i}`)]),
    )
    const commands = Array.from({ length: 12 }, (_, i) => ({
      id: `c${i}`,
      label: `x command ${i}`,
      keys: null,
    }))
    const items = paletteItems('x', source({ tasks, projects, clients, commands }))
    const count = (k: string) => items.filter((i) => i.kind === k).length
    expect([count('task'), count('project'), count('client'), count('command')]).toEqual([
      8, 5, 5, 8,
    ])
  })

  it('the_shortcuts_list_is_a_command_item', () => {
    const items = paletteItems(
      'tast',
      source({
        commands: [
          { id: 'shortcuts.show', label: 'Tastenkürzel anzeigen', keys: 'Strg+/' },
          { id: 'break.toggle', label: 'Pause starten', keys: null },
        ],
      }),
    )
    expect(items).toEqual([
      { kind: 'command', id: 'shortcuts.show', label: 'Tastenkürzel anzeigen', keys: 'Strg+/' },
    ])
  })
})
