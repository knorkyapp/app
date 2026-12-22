// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import type { Repository } from '@/storage/Repository'
import { parseSuperProductivity } from './superProductivityImport'
import {
  buildSuperProductivityBackup,
  collectBackupSnapshot,
  createSuperProductivityBackup,
  localDayKey,
  workspaceProjectId,
  type BackupSnapshot,
  type SpBackup,
} from './superProductivityExport'

const NOW = new Date(2026, 5, 18, 11, 45, 46)

interface EntityStore {
  ids: string[]
  entities: Record<string, Record<string, unknown>>
}
const asStore = (v: unknown): EntityStore => v as EntityStore
const data = (b: SpBackup) => b.data as Record<string, unknown>

/**
 * The checks Super Productivity's own `isRelatedModelDataValid` performs on an
 * imported backup, reduced to the models we emit. If an export fails these, SP
 * rejects the file — so this asserts compatibility rather than our own shape.
 */
function assertSpRelatedModelDataValid(backup: SpBackup): void {
  const d = data(backup)
  const project = asStore(d.project)
  const task = asStore(d.task)
  const section = asStore(d.section)
  const tag = asStore(d.tag)
  const projectIds = new Set(project.ids)
  const tagIds = new Set(tag.ids)
  const taskIds = new Set(task.ids)

  for (const key of [
    'project',
    'tag',
    'task',
    'archiveYoung',
    'archiveOld',
    'note',
    'issueProvider',
    'reminders',
  ]) {
    expect(d[key], `missing required model ${key}`).toBeDefined()
  }

  for (const pid of project.ids) {
    const p = project.entities[pid]
    expect(p, `no entity for project ${pid}`).toBeDefined()
    for (const tid of [...(p.taskIds as string[]), ...(p.backlogTaskIds as string[])]) {
      const t = task.entities[tid]
      expect(t, `project ${pid} lists missing task ${tid}`).toBeDefined()
      expect(t.projectId, `task ${tid} projectId disagrees with project ${pid}`).toBe(pid)
    }
    expect(Array.isArray(p.noteIds)).toBe(true)
  }

  for (const tid of task.ids) {
    const t = task.entities[tid]
    expect(t, `orphaned task id ${tid}`).toBeDefined()
    expect(projectIds.has(t.projectId as string), `task ${tid} has unknown project`).toBe(true)
    for (const g of t.tagIds as string[]) expect(tagIds.has(g)).toBe(true)
    // "task without project or tag" is a hard rejection in SP
    expect(!!t.projectId || (t.tagIds as string[]).length > 0).toBe(true)
    expect(Array.isArray(t.subTaskIds)).toBe(true)
    expect(Array.isArray(t.attachments)).toBe(true)
  }

  // sections are repaired, not rejected, but a stale ref would silently drop tasks
  for (const sid of section.ids) {
    const s = section.entities[sid]
    expect(s.contextType).toBe('PROJECT')
    expect(projectIds.has(s.contextId as string), `section ${sid} has unknown context`).toBe(true)
    for (const tid of s.taskIds as string[]) {
      expect(taskIds.has(tid), `section ${sid} lists missing task ${tid}`).toBe(true)
    }
  }

  const menuTree = d.menuTree as { projectTree: { k: string; id: string }[]; tagTree: unknown[] }
  for (const node of menuTree.projectTree) {
    expect(node.k).toBe('p')
    expect(projectIds.has(node.id), `menuTree references unknown project ${node.id}`).toBe(true)
  }
  expect(menuTree.tagTree).toEqual([])
}

/** A repository with a client, two projects under it, tasks and tracked time. */
async function seed(): Promise<{ repo: Repository; workspaceId: string }> {
  const repo = createMemoryAdapter()
  const ws = await repo.createWorkspace({ name: 'Acme Co', color: '#112233' })
  const client = await repo.createClient({
    workspaceId: ws.id,
    name: 'Globex',
    color: '#66BB6A',
  })
  const site = await repo.createProject({
    workspaceId: ws.id,
    clientId: client.id,
    name: 'Website',
    color: '#66bb6a',
  })
  const api = await repo.createProject({
    workspaceId: ws.id,
    clientId: client.id,
    name: 'API',
    color: '#66bb6a',
  })
  const nav = await repo.createTask({ projectId: site.id, title: 'Nav bar' })
  const auth = await repo.createTask({
    projectId: api.id,
    title: 'Auth',
    estimateMinutes: 90,
    dueDate: '2026-06-20',
  })
  await repo.setTaskDone(auth.id, true)

  // two entries on one local day for the same task, plus one on another day
  await repo.createEntry({
    taskId: nav.id,
    startTime: new Date(2026, 5, 15, 9, 0, 0).toISOString(),
    endTime: new Date(2026, 5, 15, 10, 0, 0).toISOString(),
  })
  await repo.createEntry({
    taskId: nav.id,
    startTime: new Date(2026, 5, 15, 14, 0, 0).toISOString(),
    endTime: new Date(2026, 5, 15, 14, 30, 0).toISOString(),
  })
  await repo.createEntry({
    taskId: auth.id,
    startTime: new Date(2026, 5, 16, 8, 0, 0).toISOString(),
    endTime: new Date(2026, 5, 16, 9, 0, 0).toISOString(),
  })
  return { repo, workspaceId: ws.id }
}

describe('localDayKey', () => {
  it('uses the local calendar day, not UTC', () => {
    // late local evening; in UTC+X this is already the next UTC day
    const local = new Date(2026, 5, 15, 23, 30, 0)
    expect(localDayKey(local.toISOString())).toBe('2026-06-15')
  })

  it('rejects unparseable input rather than inventing a day', () => {
    expect(localDayKey('not a date')).toBeNull()
  })
})

describe('buildSuperProductivityBackup', () => {
  it('writes the SP envelope', async () => {
    const { repo } = await seed()
    const backup = await createSuperProductivityBackup(repo, NOW)
    expect(backup.timestamp).toBe(NOW.getTime())
    expect(backup.lastUpdate).toBe(NOW.getTime())
    expect(backup.crossModelVersion).toBe(4.5)
    expect(data(backup).globalConfig).toBeTruthy()
  })

  it('maps clients to projects, projects to sections and tasks to tasks', async () => {
    const { repo } = await seed()
    const backup = await createSuperProductivityBackup(repo, NOW)
    const d = data(backup)

    const projects = Object.values(asStore(d.project).entities)
    expect(projects.map((p) => p.title)).toEqual(['Globex'])
    expect(projects[0].theme).toMatchObject({ primary: '#66bb6a' })

    const sections = Object.values(asStore(d.section).entities)
    expect(sections.map((s) => s.title).sort()).toEqual(['API', 'Website'])
    for (const s of sections) expect(s.contextId).toBe(projects[0].id)

    const tasks = Object.values(asStore(d.task).entities)
    expect(tasks.map((t) => t.title).sort()).toEqual(['Auth', 'Nav bar'])
    // every task is listed on its project as well as on its section
    expect((projects[0].taskIds as string[]).sort()).toEqual(asStore(d.task).ids.sort())
  })

  it('sums time entries into timeSpentOnDay per local day', async () => {
    const { repo } = await seed()
    const backup = await createSuperProductivityBackup(repo, NOW)
    const tasks = Object.values(asStore(data(backup).task).entities)

    const nav = tasks.find((t) => t.title === 'Nav bar')!
    // 60min + 30min on the same day, collapsed into one key
    expect(nav.timeSpentOnDay).toEqual({ '2026-06-15': 90 * 60_000 })
    expect(nav.timeSpent).toBe(90 * 60_000)

    const auth = tasks.find((t) => t.title === 'Auth')!
    expect(auth.timeSpentOnDay).toEqual({ '2026-06-16': 60 * 60_000 })
    expect(auth.isDone).toBe(true)
    expect(auth.timeEstimate).toBe(90 * 60_000)
    expect(auth.doneOn).toBeGreaterThan(0)
    // SP's own key for the day a task is due; a task without one gets none
    expect(auth.dueDay).toBe('2026-06-20')
    expect('dueDay' in nav).toBe(false)
  })

  it('records the work-day clock span per project', async () => {
    const { repo } = await seed()
    const backup = await createSuperProductivityBackup(repo, NOW)
    const tt = (
      data(backup).timeTracking as {
        project: Record<string, Record<string, { s: number; e: number }>>
      }
    ).project
    const [byDay] = Object.values(tt)
    // first start 09:00, last end 14:30 on the 15th
    expect(byDay['2026-06-15'].s).toBe(new Date(2026, 5, 15, 9, 0, 0).getTime())
    expect(byDay['2026-06-15'].e).toBe(new Date(2026, 5, 15, 14, 30, 0).getTime())
  })

  it('gives client-less projects a project named after their workspace', async () => {
    const repo = createMemoryAdapter()
    const ws = await repo.createWorkspace({ name: 'Personal', color: '#123456' })
    const loose = await repo.createProject({
      workspaceId: ws.id,
      name: 'Errands',
      color: '#abcdef',
    })
    await repo.createTask({ projectId: loose.id, title: 'Post office' })

    const backup = await createSuperProductivityBackup(repo, NOW)
    const projects = asStore(data(backup).project)
    expect(projects.ids).toEqual([workspaceProjectId(ws.id)])
    expect(projects.entities[workspaceProjectId(ws.id)].title).toBe('Personal')
    assertSpRelatedModelDataValid(backup)
  })

  it('flattens every workspace into one file', async () => {
    const repo = createMemoryAdapter()
    const a = await repo.createWorkspace({ name: 'A', color: '#111111' })
    const b = await repo.createWorkspace({ name: 'B', color: '#222222' })
    await repo.createClient({ workspaceId: a.id, name: 'Client A', color: '#111111' })
    await repo.createClient({ workspaceId: b.id, name: 'Client B', color: '#222222' })

    const backup = await createSuperProductivityBackup(repo, NOW)
    const titles = Object.values(asStore(data(backup).project).entities).map((p) => p.title)
    expect(titles.sort()).toEqual(['Client A', 'Client B'])
  })

  it('includes archived clients but hides them from the menu tree', async () => {
    const repo = createMemoryAdapter()
    const ws = await repo.createWorkspace({ name: 'W', color: '#111111' })
    const live = await repo.createClient({ workspaceId: ws.id, name: 'Live', color: '#111111' })
    const gone = await repo.createClient({ workspaceId: ws.id, name: 'Gone', color: '#222222' })
    await repo.archiveClient(gone.id)

    const backup = await createSuperProductivityBackup(repo, NOW)
    const projects = asStore(data(backup).project)
    expect(projects.ids.sort()).toEqual([gone.id, live.id].sort())
    expect(projects.entities[gone.id].isArchived).toBe(true)

    const tree = (data(backup).menuTree as { projectTree: { id: string }[] }).projectTree
    expect(tree.map((n) => n.id)).toEqual([live.id])
    assertSpRelatedModelDataValid(backup)
  })

  it('drops tasks whose project is gone rather than emitting an invalid one', () => {
    // a task pointing at a project that is not in the snapshot would trip SP's
    // "projectId from task not existing" check
    const snapshot: BackupSnapshot = {
      workspaces: [],
      clients: [],
      projects: [],
      tasks: [
        {
          id: 't1',
          projectId: 'ghost',
          parentId: null,
          title: 'Orphan',
          estimateMinutes: null,
          billable: true,
          done: false,
          taskType: 'timed',
          dueDate: null,
          starred: false,
          myDay: null,
          tagIds: [],
          sortOrder: 0,
          hourlyRateCents: null,
          createdAt: NOW.toISOString(),
          updatedAt: NOW.toISOString(),
          deletedAt: null,
        },
      ],
      descriptions: new Map(),
      entries: [],
      links: [],
    }
    const backup = buildSuperProductivityBackup(snapshot, NOW)
    expect(asStore(data(backup).task).ids).toEqual([])
    assertSpRelatedModelDataValid(backup)
  })

  it('satisfies the checks Super Productivity runs on import', async () => {
    const { repo } = await seed()
    assertSpRelatedModelDataValid(await createSuperProductivityBackup(repo, NOW))
  })

  it('is deterministic for the same snapshot', async () => {
    const { repo } = await seed()
    const snapshot = await collectBackupSnapshot(repo)
    const a = buildSuperProductivityBackup(snapshot, NOW)
    const b = buildSuperProductivityBackup(snapshot, NOW)
    expect(JSON.stringify(a)).toBe(JSON.stringify(b))
  })
})

describe('round trip through the importer', () => {
  it('comes back as the same clients, projects, tasks and tracked time', async () => {
    const { repo } = await seed()
    const backup = await createSuperProductivityBackup(repo, NOW)

    const plan = parseSuperProductivity(backup)
    expect(plan.clients.map((c) => c.name)).toEqual(['Globex'])
    expect(plan.projects.map((p) => p.name).sort()).toEqual(['API', 'Website'])
    expect(plan.tasks.map((t) => t.title).sort()).toEqual(['Auth', 'Nav bar'])

    // each task keeps the project it started in
    const projectOf = new Map(plan.projects.map((p) => [p.key, p.name]))
    const byTitle = new Map(plan.tasks.map((t) => [t.title, projectOf.get(t.projectKey)]))
    expect(byTitle.get('Nav bar')).toBe('Website')
    expect(byTitle.get('Auth')).toBe('API')
    expect(plan.tasks.find((t) => t.title === 'Auth')?.done).toBe(true)

    // one synthesized entry per task-day, carrying that day's total
    expect(plan.entries).toHaveLength(2)
    const durations = plan.entries
      .map((e) => Date.parse(e.endTime) - Date.parse(e.startTime))
      .sort((a, b) => a - b)
    expect(durations).toEqual([60 * 60_000, 90 * 60_000])
  })

  // A backup is also how issue provenance travels between machines. SP's own
  // task fields cannot carry the identifier and url, so this is the one thing
  // in the round trip that depends on our extra key rather than SP's schema.
  it('restores an issue link without asking the provider anything', async () => {
    const repo = createMemoryAdapter()
    const ws = await repo.createWorkspace({ name: 'Acme Co', color: '#112233' })
    const project = await repo.createProject({ workspaceId: ws.id, name: 'API', color: '#66bb6a' })
    await repo.createTaskFromIssue(
      { projectId: project.id, title: 'Refactor login form' },
      {
        source: 'linear',
        externalId: '00000000-0000-4000-8000-000000000042',
        identifier: 'ENG-42',
        url: 'https://linear.app/acme/issue/ENG-42/refactor-login-form',
      },
    )
    const backup = await createSuperProductivityBackup(repo, NOW)
    assertSpRelatedModelDataValid(backup)

    const fresh = createMemoryAdapter()
    const freshWs = await fresh.createWorkspace({ name: 'Restored', color: '#000000' })
    const { importSuperProductivity } = await import('./superProductivityImport')
    // no resolver: a self-written backup already holds everything a link needs
    const summary = await importSuperProductivity(fresh, backup, freshWs.id)

    expect(summary.links).toBe(1)
    expect(summary.linksSkipped).toBe(0)
    const [link] = await fresh.listTaskLinks()
    expect(link.identifier).toBe('ENG-42')
    expect(link.url).toBe('https://linear.app/acme/issue/ENG-42/refactor-login-form')
    expect(link.externalId).toBe('00000000-0000-4000-8000-000000000042')

    const [task] = await fresh.listTasks({ includeDone: true })
    expect(link.taskId).toBe(task.id)
    expect(task.title).toBe('Refactor login form')
  })

  // SP has no breaks: they travel in a key of their own beside SP's `data`.
  it('carries finished breaks, and a second import does not double them', async () => {
    const { repo } = await seed()
    await repo.addBreak('d', '2026-06-17T10:00:00.000Z', '2026-06-17T10:20:00.000Z', 'coffee')
    await repo.startBreak('d', '') // still running: not a finished break yet
    const backup = await createSuperProductivityBackup(repo, NOW)
    assertSpRelatedModelDataValid(backup)
    expect(backup.breaks).toEqual([
      {
        startTime: '2026-06-17T10:00:00.000Z',
        endTime: '2026-06-17T10:20:00.000Z',
        note: 'coffee',
      },
    ])

    const fresh = createMemoryAdapter()
    const ws = await fresh.createWorkspace({ name: 'Restored', color: '#000000' })
    const { importSuperProductivity } = await import('./superProductivityImport')
    await importSuperProductivity(fresh, backup, ws.id)
    await importSuperProductivity(fresh, backup, ws.id)

    const all = await fresh.listBreaks('2026-01-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z')
    expect(all).toMatchObject([
      {
        startTime: '2026-06-17T10:00:00.000Z',
        endTime: '2026-06-17T10:20:00.000Z',
        note: 'coffee',
      },
    ])
  })

  it('skips a malformed break in the file and imports the rest', async () => {
    const { repo } = await seed()
    const backup = await createSuperProductivityBackup(repo, NOW)
    const raw = {
      ...backup,
      breaks: [
        { startTime: 'yesterday', endTime: '2026-06-17T10:20:00.000Z' },
        { startTime: '2026-06-17T11:00:00.000Z', endTime: '2026-06-17T10:00:00.000Z' },
        { startTime: '2026-06-17T12:00:00.000Z', endTime: '2026-06-17T12:30:00.000Z' },
      ],
    }
    const fresh = createMemoryAdapter()
    const ws = await fresh.createWorkspace({ name: 'Restored', color: '#000000' })
    const { importSuperProductivity } = await import('./superProductivityImport')
    await importSuperProductivity(fresh, raw, ws.id)

    const all = await fresh.listBreaks('2026-01-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z')
    expect(all.map((b) => b.startTime)).toEqual(['2026-06-17T12:00:00.000Z'])
  })

  it('survives a full re-import into a fresh repository', async () => {
    const { repo } = await seed()
    const backup = await createSuperProductivityBackup(repo, NOW)

    const fresh = createMemoryAdapter()
    const ws = await fresh.createWorkspace({ name: 'Restored', color: '#000000' })
    const { importSuperProductivity } = await import('./superProductivityImport')
    const summary = await importSuperProductivity(fresh, backup, ws.id)

    expect(summary).toEqual({
      clients: 1,
      projects: 2,
      tasks: 2,
      entries: 2,
      links: 0,
      linksPending: 0,
      linksSkipped: 0,
    })
    const tasks = await fresh.listTasks({ includeDone: true })
    expect(tasks.map((t) => t.title).sort()).toEqual(['Auth', 'Nav bar'])
  })
})
