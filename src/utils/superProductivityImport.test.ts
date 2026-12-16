// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { __setRepository } from '@/storage'
import { PlanLimitError } from '@/capabilities/planLimitError'
import type { Limits } from '@/capabilities/editableSet'
import { planAnswer } from '@/capabilities/testing/readOnlyWorld'
import { useAccountStore } from '@/stores/account'
import { usePlanStore } from '@/stores/plan'
import { useWorkspacesStore } from '@/stores/workspaces'
import type { ImportPreview } from './importPreview'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import {
  parseSuperProductivity,
  importSuperProductivity,
  type LinkResolver,
} from './superProductivityImport'

// Trimmed synthetic SP export: one project (Acme) with a section (Frontend),
// a live task in that section, and an archived done task with no section.
const raw = {
  data: {
    project: {
      ids: ['p1', 'pEmpty'],
      entities: {
        p1: { id: 'p1', title: 'Acme', theme: { primary: '#66BB6A' }, taskIds: ['t1', 't2'] },
        pEmpty: { id: 'pEmpty', title: 'Inbox', theme: { primary: '#29a1aa' }, taskIds: [] },
      },
    },
    issueProvider: {
      ids: ['ip1', 'ip2'],
      entities: {
        ip1: { id: 'ip1', issueProviderKey: 'LINEAR' },
        ip2: { id: 'ip2', issueProviderKey: 'GITHUB', repoFullname: 'acme/web' },
      },
    },
    section: {
      ids: ['s1'],
      entities: {
        s1: {
          id: 's1',
          title: 'Frontend',
          contextId: 'p1',
          contextType: 'PROJECT',
          taskIds: ['t1'],
        },
      },
    },
    task: {
      ids: ['t1'],
      entities: {
        t1: {
          id: 't1',
          title: 'Build UI',
          projectId: 'p1',
          isDone: false,
          dueDay: '2026-11-14',
          timeSpentOnDay: { '2026-04-22': 3_600_000 },
          // SP keeps only the provider's own key — no identifier, no url
          issueType: 'LINEAR',
          issueProviderId: 'ip1',
          issueId: '00000000-0000-4000-8000-000000000042',
        },
      },
    },
    archiveOld: {
      task: {
        ids: ['t2'],
        entities: {
          t2: {
            id: 't2',
            title: 'Old bug',
            projectId: 'p1',
            isDone: true,
            // not a day: dropped, the task is still imported
            dueDay: '2025-02-30',
            timeSpentOnDay: { '2025-08-07': 1_800_000, '2025-08-08': 0 },
          },
        },
      },
    },
  },
}

describe('parseSuperProductivity', () => {
  it('maps projects→clients, sections+fallback→projects, tasks and time', () => {
    const plan = parseSuperProductivity(raw)

    // empty project (Inbox) skipped; Acme imported with its theme color
    expect(plan.clients).toEqual([{ key: 'p1', name: 'Acme', color: '#66bb6a' }])

    // section project + a fallback project (named after the client) for the section-less task
    expect(plan.projects).toEqual([
      { key: 's1', clientKey: 'p1', name: 'Frontend', color: '#66bb6a' },
      { key: 'fallback:p1', clientKey: 'p1', name: 'Acme', color: '#66bb6a' },
    ])

    expect(plan.tasks).toEqual([
      { key: 't1', projectKey: 's1', title: 'Build UI', done: false, dueDate: '2026-11-14' },
      { key: 't2', projectKey: 'fallback:p1', title: 'Old bug', done: true, dueDate: null },
    ])

    // one entry per day with ms>0 (the 0ms day is skipped), 1h => start+1h
    expect(plan.entries).toHaveLength(2)
    const t1Entry = plan.entries.find((e) => e.taskKey === 't1')!
    expect(Date.parse(t1Entry.endTime) - Date.parse(t1Entry.startTime)).toBe(3_600_000)
    expect(plan.entries.some((e) => e.taskKey === 't2')).toBe(true)
  })

  it('falls back to a default color for invalid/missing theme colors', () => {
    const plan = parseSuperProductivity({
      data: {
        project: { ids: ['p1'], entities: { p1: { id: 'p1', title: 'X', taskIds: ['t1'] } } },
        task: {
          ids: ['t1'],
          entities: { t1: { id: 't1', title: 'a', projectId: 'p1', timeSpentOnDay: {} } },
        },
      },
    })
    expect(plan.clients[0].color).toBe('#3257e8')
  })

  it('throws a friendly error for non-SP input', () => {
    expect(() => parseSuperProductivity({})).toThrow(/Super Productivity/)
    expect(() => parseSuperProductivity({ data: {} })).toThrow(/Super Productivity/)
  })
})

describe('importSuperProductivity (memory adapter)', () => {
  it('writes clients, projects, tasks (with done) and time entries, all tagged with the given workspace', async () => {
    const repo = createMemoryAdapter()
    const summary = await importSuperProductivity(repo, raw, 'w1')

    expect(summary).toEqual({
      clients: 1,
      projects: 2,
      tasks: 2,
      entries: 2,
      links: 0,
      linksPending: 1, // no resolver passed: t1's Linear issue keeps its id and waits
      linksSkipped: 0,
    })

    const clients = await repo.listClients()
    expect(clients.map((c) => c.name)).toEqual(['Acme'])
    expect(clients.every((c) => c.workspaceId === 'w1')).toBe(true)

    const projects = await repo.listProjects()
    expect(projects).toHaveLength(2)
    expect(projects.every((p) => p.workspaceId === 'w1')).toBe(true)

    const tasks = await repo.listTasks({ includeDone: true })
    expect(tasks).toHaveLength(2)
    expect(tasks.filter((t) => t.done).map((t) => t.title)).toEqual(['Old bug'])

    // both tasks got their day entries
    const total = (await Promise.all(tasks.map((t) => repo.listEntriesByTask(t.id)))).flat()
    expect(total).toHaveLength(2)
  })

  /** For the import's progress bar: every write counts, up to the total. */
  it('reports progress after every write, from 0 to the total', async () => {
    const repo = createMemoryAdapter()
    const seen: Array<[number, number]> = []

    await importSuperProductivity(repo, raw, 'w1', undefined, (done, total) =>
      seen.push([done, total]),
    )

    const total = 1 + 2 + 2 + 2 // clients, projects, tasks, entries
    expect(seen[0]).toEqual([0, total])
    expect(seen.at(-1)).toEqual([total, total])
    expect(seen.map(([d]) => d)).toEqual(Array.from({ length: total + 1 }, (_, i) => i))
  })
})

// SP records `issueType`/`issueId` and nothing else, so these tests cover both
// what is read out of the backup and what happens when the provider cannot fill
// in the missing identifier and url.
describe('issue links', () => {
  const issueBackup = (task: Record<string, unknown>) => ({
    data: {
      project: { ids: ['p1'], entities: { p1: { id: 'p1', title: 'Acme' } } },
      issueProvider: {
        ids: ['ip1', 'ip2'],
        entities: {
          ip1: { id: 'ip1', issueProviderKey: 'LINEAR' },
          ip2: { id: 'ip2', issueProviderKey: 'GITHUB', repoFullname: 'acme/web' },
        },
      },
      task: { ids: [String(task.id)], entities: { [String(task.id)]: task } },
    },
  })

  it('plans a linear link from the task issue fields', () => {
    const plan = parseSuperProductivity(raw)
    expect(plan.links).toEqual([
      {
        taskKey: 't1',
        source: 'linear',
        externalId: '00000000-0000-4000-8000-000000000042',
      },
    ])
  })

  it('prepends the provider repository to a github issue number', () => {
    const plan = parseSuperProductivity(
      issueBackup({
        id: 'g1',
        title: 'Gh',
        projectId: 'p1',
        issueType: 'GITHUB',
        issueProviderId: 'ip2',
        issueId: 42, // SP stores github numbers unquoted
      }),
    )
    expect(plan.links).toEqual([{ taskKey: 'g1', source: 'github', externalId: 'acme/web#42' }])
  })

  it('skips a github task whose provider has no repository', () => {
    const plan = parseSuperProductivity(
      issueBackup({
        id: 'g2',
        title: 'Gh',
        projectId: 'p1',
        issueType: 'GITHUB',
        issueProviderId: 'ip1', // linear provider: carries no repoFullname
        issueId: 42,
      }),
    )
    expect(plan.links).toEqual([])
  })

  it('links both of two tasks sharing one issue', () => {
    const dup = {
      data: {
        project: { ids: ['p1'], entities: { p1: { id: 'p1', title: 'Acme' } } },
        task: {
          ids: ['a', 'b'],
          entities: {
            a: { id: 'a', title: 'A', projectId: 'p1', issueType: 'LINEAR', issueId: 'uuid-1' },
            b: { id: 'b', title: 'B', projectId: 'p1', issueType: 'LINEAR', issueId: 'uuid-1' },
          },
        },
      },
    }
    expect(parseSuperProductivity(dup).links).toEqual([
      { taskKey: 'a', source: 'linear', externalId: 'uuid-1' },
      { taskKey: 'b', source: 'linear', externalId: 'uuid-1' },
    ])
  })

  it('writes the resolved identifier and url as a task link', async () => {
    const repo = createMemoryAdapter()
    const resolve: LinkResolver = async (link) => ({
      identifier: 'ENG-214',
      url: `https://linear.app/acme/issue/ENG-214/${link.externalId}`,
    })

    const summary = await importSuperProductivity(repo, raw, 'w1', resolve)
    expect(summary.links).toBe(1)
    expect(summary.linksPending).toBe(0)
    expect(summary.linksSkipped).toBe(0)

    const links = await repo.listTaskLinks()
    expect(links).toHaveLength(1)
    expect(links[0].source).toBe('linear')
    expect(links[0].externalId).toBe('00000000-0000-4000-8000-000000000042')
    expect(links[0].identifier).toBe('ENG-214')

    // the link belongs to the task the issue came from, not just any task
    const tasks = await repo.listTasks({ includeDone: true })
    const linked = tasks.find((t) => t.id === links[0].taskId)!
    expect(linked.title).toBe('Build UI')
  })

  /** Linear not connected yet: the issue's id is kept, the rest comes later. */
  it('keeps the issue id when the issue cannot be looked up now', async () => {
    const repo = createMemoryAdapter()
    const summary = await importSuperProductivity(repo, raw, 'w1', async () => null)

    expect(summary).toMatchObject({ tasks: 2, links: 0, linksPending: 1, linksSkipped: 0 })
    expect(await repo.listTaskLinks()).toEqual([
      expect.objectContaining({
        source: 'linear',
        externalId: '00000000-0000-4000-8000-000000000042',
        identifier: null,
        url: null,
      }),
    ])
  })

  it('imports the task unlinked when its issue was deleted', async () => {
    const repo = createMemoryAdapter()
    const summary = await importSuperProductivity(repo, raw, 'w1', async () => 'gone')

    expect(summary).toMatchObject({ tasks: 2, links: 0, linksPending: 0, linksSkipped: 1 })
    expect(await repo.listTaskLinks()).toEqual([])
  })

  it('links a task whose issue another task is linked to as well', async () => {
    const repo = createMemoryAdapter()
    const ws = await repo.createWorkspace({ name: 'Other', color: '#000000' })
    const client = await repo.createClient({ name: 'C', color: '#000000', workspaceId: ws.id })
    const project = await repo.createProject({
      name: 'P',
      color: '#000000',
      clientId: client.id,
      workspaceId: ws.id,
    })
    await repo.createTaskFromIssue(
      { projectId: project.id, title: 'Elsewhere' },
      { source: 'linear', externalId: '00000000-0000-4000-8000-000000000042' },
    )

    const summary = await importSuperProductivity(repo, raw, 'w1', async () => null)

    expect(summary).toMatchObject({ tasks: 2, linksSkipped: 0 })
    expect(await repo.listTaskLinks()).toHaveLength(2)
  })
})

describe('importing the same backup again', () => {
  // Day entries, sorted: what a re-import must neither double nor drop.
  async function entryTimes(repo: ReturnType<typeof createMemoryAdapter>) {
    const entries = await repo.listEntries({
      from: '2000-01-01T00:00:00.000Z',
      to: '2100-01-01T00:00:00.000Z',
    })
    return entries.map((e) => `${e.taskId}|${e.startTime}|${e.endTime}`).sort()
  }

  it('adds nothing the first import already wrote', async () => {
    const repo = createMemoryAdapter()
    await importSuperProductivity(repo, raw, 'w1')
    const before = {
      clients: await repo.listAllClients(),
      projects: await repo.listAllProjects(),
      tasks: await repo.listTasks({ includeDone: true }),
      entries: await entryTimes(repo),
      links: await repo.listTaskLinks(),
    }

    const summary = await importSuperProductivity(repo, raw, 'w1')

    expect(summary).toEqual({
      clients: 0,
      projects: 0,
      tasks: 0,
      entries: 0,
      links: 0,
      linksPending: 0,
      linksSkipped: 0,
    })
    expect(await repo.listAllClients()).toEqual(before.clients)
    expect(await repo.listAllProjects()).toEqual(before.projects)
    expect(await repo.listTasks({ includeDone: true })).toEqual(before.tasks)
    expect(await entryTimes(repo)).toEqual(before.entries)
    expect(await repo.listTaskLinks()).toEqual(before.links)
  })

  it('adds what is new in the newer backup, and the time tracked since', async () => {
    const repo = createMemoryAdapter()
    await importSuperProductivity(repo, raw, 'w1')
    const newer = structuredClone(raw)
    const t1: { isDone: boolean; timeSpentOnDay: Record<string, number> } =
      newer.data.task.entities.t1
    t1.isDone = true
    t1.timeSpentOnDay = { '2026-04-22': 5_400_000, '2026-04-23': 600_000 }
    newer.data.task.ids.push('t3')
    Object.assign(newer.data.task.entities, {
      t3: { id: 't3', title: 'New task', projectId: 'p1', timeSpentOnDay: {} },
    })

    const summary = await importSuperProductivity(repo, newer, 'w1')

    expect(summary).toMatchObject({ clients: 0, projects: 0, tasks: 1, entries: 2 })
    const tasks = await repo.listTasks({ includeDone: true })
    expect(tasks.map((t) => t.title).sort()).toEqual(['Build UI', 'New task', 'Old bug'])
    const buildUi = tasks.find((t) => t.title === 'Build UI')!
    expect(buildUi.done).toBe(true)
    const entries = await repo.listEntriesByTask(buildUi.id)
    expect(entries.map((e) => e.durationMs).sort((a, b) => a - b)).toEqual([600_000, 5_400_000])
  })

  // two tasks on one day, the second after the first
  const twoTasks = (firstMs: number) => ({
    data: {
      project: { ids: ['p1'], entities: { p1: { id: 'p1', title: 'Acme' } } },
      task: {
        ids: ['a', 'b'],
        entities: {
          a: { id: 'a', title: 'A', projectId: 'p1', timeSpentOnDay: { '2026-04-22': firstMs } },
          b: { id: 'b', title: 'B', projectId: 'p1', timeSpentOnDay: { '2026-04-22': 3_600_000 } },
        },
      },
      timeTracking: {
        project: {
          p1: {
            '2026-04-22': {
              s: new Date(2026, 3, 22, 10).getTime(),
              e: new Date(2026, 3, 22, 18).getTime(),
            },
          },
        },
        tag: {},
      },
    },
  })

  it('finds a day again whose start moved since', async () => {
    const repo = createMemoryAdapter()
    await importSuperProductivity(repo, twoTasks(3_600_000), 'w1')

    // A got longer, so B is planned later than it is stored
    const summary = await importSuperProductivity(repo, twoTasks(5_400_000), 'w1')

    expect(summary.entries).toBe(1)
    const entries = await repo.listEntries({
      from: '2000-01-01T00:00:00.000Z',
      to: '2100-01-01T00:00:00.000Z',
    })
    expect(entries.map((e) => e.durationMs).sort((x, y) => x - y)).toEqual([3_600_000, 5_400_000])
  })

  /** Every import before this one put a day's time at 09:00. */
  it.each([
    ['as long', 3_600_000, 0],
    ['longer in the backup', 7_200_000, 1],
  ])('finds the 09:00 entry of an earlier version, %s', async (_, ms, written) => {
    const repo = createMemoryAdapter()
    await importSuperProductivity(repo, twoTasks(3_600_000), 'w1')
    const a = (await repo.listTasks({ includeDone: true })).find((t) => t.title === 'A')!
    const [old] = await repo.listEntriesByTask(a.id)
    const was = { startTime: old.startTime, endTime: old.endTime, note: old.note }
    const nine = new Date(2026, 3, 22, 9).getTime()
    await repo.updateEntry(
      old.id,
      {
        ...was,
        startTime: new Date(nine).toISOString(),
        endTime: new Date(nine + 3_600_000).toISOString(),
      },
      was,
    )
    // time tracked here later that day is not the import's
    await repo.createEntry({
      taskId: a.id,
      startTime: new Date(2026, 3, 22, 20).toISOString(),
      endTime: new Date(2026, 3, 22, 21).toISOString(),
    })

    const summary = await importSuperProductivity(repo, twoTasks(ms), 'w1')

    expect(summary.entries).toBe(written)
    const entries = await repo.listEntriesByTask(a.id)
    expect(entries.map((e) => e.durationMs).sort((x, y) => x - y)).toEqual([3_600_000, ms])
  })

  it('creates timed tasks in a to-do project', async () => {
    const repo = createMemoryAdapter()
    await importSuperProductivity(repo, raw, 'w1')
    for (const p of await repo.listAllProjects()) {
      await repo.updateProject({ ...p, defaultTaskType: 'todo' }, p)
    }
    const newer = structuredClone(raw)
    newer.data.task.ids.push('t3')
    Object.assign(newer.data.task.entities, {
      t3: { id: 't3', title: 'New task', projectId: 'p1', timeSpentOnDay: {} },
    })

    await importSuperProductivity(repo, newer, 'w1')

    const created = (await repo.listTasks({ includeDone: true })).find(
      (t) => t.title === 'New task',
    )
    expect(created?.taskType).toBe('timed')
  })

  async function importIntoTodoProject(
    setup: (repo: ReturnType<typeof createMemoryAdapter>, projectId: string) => Promise<void>,
  ) {
    const repo = createMemoryAdapter()
    const client = await repo.createClient({ workspaceId: 'w1', name: 'Acme', color: '#66BB6A' })
    const project = await repo.createProject({
      workspaceId: 'w1',
      clientId: client.id,
      name: 'Frontend',
      color: '#66BB6A',
    })
    await setup(repo, project.id)
    await importSuperProductivity(repo, raw, 'w1')
    return repo
  }

  it('does not merge into a to-do of the same title', async () => {
    const repo = await importIntoTodoProject(async (r, projectId) => {
      await r.createTask({ projectId, title: 'Build UI', taskType: 'todo' })
    })
    const tasks = (await repo.listTasks({ includeDone: true })).filter(
      (t) => t.title === 'Build UI',
    )
    expect(tasks.map((t) => t.taskType).sort()).toEqual(['timed', 'todo'])
    const timed = tasks.find((t) => t.taskType === 'timed')!
    expect(await repo.listEntriesByTask(timed.id)).not.toHaveLength(0)
  })

  it('does not merge into a to-do linked to the same issue', async () => {
    const repo = await importIntoTodoProject(async (r, projectId) => {
      const todo = await r.createTask({ projectId, title: 'Renamed', taskType: 'todo' })
      await r.linkTask(todo.id, {
        source: 'linear',
        externalId: '00000000-0000-4000-8000-000000000042',
        identifier: 'ENG-1',
        url: 'https://linear.app/x/issue/ENG-1',
      })
    })
    const tasks = await repo.listTasks({ includeDone: true })
    const timed = tasks.find((t) => t.title === 'Build UI')!
    expect(timed.taskType).toBe('timed')
    expect(await repo.listEntriesByTask(timed.id)).not.toHaveLength(0)
  })

  /** The usual way a link appears: the backup was imported before the issue was linked. */
  it('links a task an earlier import wrote without its issue', async () => {
    const repo = createMemoryAdapter()
    const unlinked = structuredClone(raw)
    delete (unlinked.data.task.entities.t1 as { issueType?: string }).issueType
    await importSuperProductivity(repo, unlinked, 'w1')

    const summary = await importSuperProductivity(repo, raw, 'w1')

    expect(summary).toMatchObject({ tasks: 0, linksPending: 1 })
    const [link] = await repo.listTaskLinks()
    const task = (await repo.listTasks({ includeDone: true })).find((t) => t.id === link.taskId)
    expect(task?.title).toBe('Build UI')
  })

  it('keeps two tasks of the same title as two tasks', async () => {
    const twins = structuredClone(raw)
    twins.data.task.ids.push('t1b')
    Object.assign(twins.data.task.entities, {
      t1b: { id: 't1b', title: 'Build UI', projectId: 'p1', timeSpentOnDay: {} },
    })
    twins.data.section.entities.s1.taskIds.push('t1b')
    const repo = createMemoryAdapter()
    await importSuperProductivity(repo, twins, 'w1')

    const summary = await importSuperProductivity(repo, twins, 'w1')

    expect(summary.tasks).toBe(0)
    const titles = (await repo.listTasks({ includeDone: true })).map((t) => t.title)
    expect(titles.filter((t) => t === 'Build UI')).toHaveLength(2)
  })

  it('imports into another workspace as new data', async () => {
    const repo = createMemoryAdapter()
    await importSuperProductivity(repo, raw, 'w1')

    const summary = await importSuperProductivity(repo, raw, 'w2')

    expect(summary).toMatchObject({ clients: 1, projects: 2, tasks: 2, entries: 2 })
  })
})

// The plan is asked before anything is written: an account over its limits
// refuses the whole import, not a part of it after sync.
describe('before writing', () => {
  it('says what the import will add and where, and writes nothing when refused', async () => {
    const repo = createMemoryAdapter()
    const refuse = vi.fn(() => {
      throw new Error('over the plan')
    })

    await expect(
      importSuperProductivity(repo, raw, 'w1', undefined, undefined, refuse),
    ).rejects.toThrow('over the plan')

    expect(refuse).toHaveBeenCalledWith({
      workspaceId: 'w1',
      newClients: 1,
      newProjects: 2,
      newTasks: 2,
      existingClientIds: [],
      existingProjectIds: [],
    })
    expect(await repo.listAllClients()).toEqual([])
    expect(await repo.listAllProjects()).toEqual([])
    expect(await repo.listTasks({ includeDone: true })).toEqual([])
  })

  it('names only the projects an import writes into again', async () => {
    const repo = createMemoryAdapter()
    await importSuperProductivity(repo, raw, 'w1')
    const allow = vi.fn()

    // the same backup again writes nothing, so it names nothing
    await importSuperProductivity(repo, raw, 'w1', undefined, undefined, allow)
    expect(allow.mock.calls[0][0]).toMatchObject({
      newClients: 0,
      newProjects: 0,
      newTasks: 0,
      existingClientIds: [],
      existingProjectIds: [],
    })

    // time tracked since on the old bug: its project gets an entry
    const later = structuredClone(raw)
    Object.assign(later.data.archiveOld.task.entities.t2.timeSpentOnDay, { '2025-08-09': 600_000 })
    await importSuperProductivity(repo, later, 'w1', undefined, undefined, allow)
    const oldBug = (await repo.listTasks({ includeDone: true })).find((t) => t.title === 'Old bug')!
    expect(allow.mock.calls[1][0].existingProjectIds).toEqual([oldBug.projectId])
  })
})

// What the plan is asked about is what the import will really write, where
// the task it writes to is now.
describe('before writing, on a limited plan', () => {
  let repo: ReturnType<typeof createMemoryAdapter>
  const guard = (preview: ImportPreview) => usePlanStore().guardImport(preview)

  beforeEach(() => {
    setActivePinia(createPinia())
    repo = createMemoryAdapter()
    __setRepository(repo)
    useAccountStore().account = { endpoint: 'e', subject: 'u1', email: null, name: null }
  })
  afterEach(() => vi.useRealTimers())

  async function applyPlan(limits: Limits) {
    const plan = usePlanStore()
    plan.cached = { subject: 'u1', answer: planAnswer(limits) }
    await plan.refreshItems()
    return plan
  }

  async function snapshot() {
    return {
      projects: await repo.listAllProjects(),
      tasks: await repo.listTasks({ includeDone: true }),
      links: await repo.listTaskLinks(),
    }
  }

  it('lets an unchanged backup in again where an imported project became read-only', async () => {
    const ws = (await useWorkspacesStore().create({ name: 'W', color: '#000000' }))!
    await importSuperProductivity(repo, raw, ws.id)
    const plan = await applyPlan({ workspaces: 1, clients: 1, projects: 1, tasks: null })
    const ids = (await repo.listAllProjects()).map((p) => p.id)
    expect(ids.filter((id) => !plan.rules.projectIdEditable(id))).toHaveLength(1)
    const before = await snapshot()

    const summary = await importSuperProductivity(repo, raw, ws.id, undefined, undefined, guard)

    expect(summary).toMatchObject({ clients: 0, projects: 0, tasks: 0, entries: 0 })
    expect(plan.upgradeFor).toBeNull()
    expect(await snapshot()).toEqual(before)
  })

  it('refuses to mark done a linked task that moved into a read-only project', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const ws = (await useWorkspacesStore().create({ name: 'W', color: '#000000' }))!
    await importSuperProductivity(repo, raw, ws.id)
    vi.setSystemTime(new Date('2026-01-02T00:00:00Z'))
    const later = await repo.createProject({
      name: 'Later',
      color: '#000000',
      clientId: null,
      workspaceId: ws.id,
    })
    vi.useRealTimers()
    const linked = (await repo.listTasks({ includeDone: true })).find(
      (t) => t.title === 'Build UI',
    )!
    await repo.updateTask({ ...linked, projectId: later.id }, linked)
    const plan = await applyPlan({ workspaces: 1, clients: 1, projects: 2, tasks: null })
    expect(plan.rules.projectIdEditable(later.id)).toBe(false)
    const before = await snapshot()
    const doneNow = structuredClone(raw)
    doneNow.data.task.entities.t1.isDone = true

    await expect(
      importSuperProductivity(repo, doneNow, ws.id, undefined, undefined, guard),
    ).rejects.toBeInstanceOf(PlanLimitError)

    expect(plan.upgradeFor).toBe('read-only')
    expect(await snapshot()).toEqual(before)
  })
})
