// Export all data as a Super Productivity (SP) backup: the exact inverse of
// superProductivityImport.ts, so a backup written here round-trips back in.
//
// Client    -> SP Project
// Project   -> SP Section (under its client's project)
// Task      -> SP Task    (projectId = its client's project)
// TimeEntry -> SP timeSpentOnDay { localDate: ms }, summed per day
// TaskLink  -> SP task `trackerIssue` (an extra key; see below)
// Break     -> `breaks` beside SP's `data` (SP has no breaks; it ignores the key)
//
// A Workspace has no SP counterpart, so one backup flattens every workspace
// into one project list. Client-less projects have no client
// to become a section of, so each workspace also gets a synthetic SP project
// named after it to host them.
//
// The shape is constrained by SP's own import checks — see its
// `isRelatedModelDataValid`: every id in project.taskIds/section.taskIds must
// resolve to a task, each task's projectId must match its project, and every
// task needs a project or a tag. buildSuperProductivityBackup is pure so those
// invariants can be asserted in a unit test.

import type { Break, Client, Project, Task, TimeEntry, Workspace } from '@/domain/types'
import type { Repository, TaskLink } from '@/storage/Repository'
import {
  SP_CROSS_MODEL_VERSION,
  SP_DEFAULT_ADVANCED_CFG,
  spDefaultGlobalConfig,
  spTheme,
  spTodayTag,
} from './spDefaults'
import { APP_NAME, APP_SLUG } from '@/config/app'

/** Widest range `listEntries` will ever be asked for — i.e. "everything". */
const ALL_TIME = { from: '0001-01-01T00:00:00.000Z', to: '9999-12-31T23:59:59.999Z' }

const DEFAULT_COLOR = '#3257e8'

export interface BackupSnapshot {
  workspaces: Workspace[]
  clients: Client[]
  /** Each task's text, by its id; a task without one is left out. */
  descriptions: ReadonlyMap<string, string>
  projects: Project[]
  tasks: Task[]
  entries: TimeEntry[]
  links: TaskLink[]
  breaks?: Break[]
}

/** A finished break as the backup carries it. */
export interface BackupBreak {
  startTime: string
  endTime: string
  note: string
}

export interface SpBackup {
  timestamp: number
  lastUpdate: number
  crossModelVersion: number
  data: Record<string, unknown>
  breaks: BackupBreak[]
}

/** Read every entity the backup needs, archived and done included. */
export async function collectBackupSnapshot(repo: Repository): Promise<BackupSnapshot> {
  const [workspaces, clients, projects, tasks, descriptions, entries, links, breaks] =
    await Promise.all([
      repo.listAllWorkspaces(),
      repo.listAllClients(),
      repo.listAllProjects(),
      repo.listTasks({ includeDone: true }),
      repo.listTaskDescriptions(),
      repo.listEntries(ALL_TIME),
      repo.listTaskLinks(),
      repo.listBreaks(ALL_TIME.from, ALL_TIME.to),
    ])
  return { workspaces, clients, projects, tasks, descriptions, entries, links, breaks }
}

interface EntityStore<T> {
  ids: string[]
  entities: Record<string, T>
}

function store<T extends { id: string }>(items: T[]): EntityStore<T> {
  return {
    ids: items.map((i) => i.id),
    entities: Object.fromEntries(items.map((i) => [i.id, i])),
  }
}

function emptyStore(): EntityStore<never> {
  return { ids: [], entities: {} }
}

function emptyArchive(): Record<string, unknown> {
  return {
    task: emptyStore(),
    timeTracking: { project: {}, tag: {} },
    lastTimeTrackingFlush: 0,
    lastFlush: 0,
  }
}

const msOrZero = (iso: string | null | undefined): number => {
  if (!iso) return 0
  const ms = Date.parse(iso)
  return Number.isNaN(ms) ? 0 : ms
}

const pad = (n: number): string => String(n).padStart(2, '0')

/** Local calendar day of an instant, as SP's `YYYY-MM-DD` day key. */
export function localDayKey(iso: string): string | null {
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return null
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const color = (c: string | undefined): string =>
  typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c) ? c.toLowerCase() : DEFAULT_COLOR

/** Id of the synthetic SP project standing in for a whole workspace. */
export const workspaceProjectId = (workspaceId: string): string => `${APP_SLUG}-ws-${workspaceId}`

interface DayTotals {
  /** taskId -> day -> ms */
  perTask: Map<string, Map<string, number>>
  /** taskId -> day -> [earliest start ms, latest end ms] */
  spanPerTask: Map<string, Map<string, [number, number]>>
}

/** Fold time entries into per-task, per-local-day totals and clock spans. */
function foldEntries(entries: TimeEntry[]): DayTotals {
  const perTask = new Map<string, Map<string, number>>()
  const spanPerTask = new Map<string, Map<string, [number, number]>>()

  for (const e of entries) {
    const day = localDayKey(e.startTime)
    if (!day) continue
    const ms = Math.max(0, Math.round(e.durationMs))

    let days = perTask.get(e.taskId)
    if (!days) perTask.set(e.taskId, (days = new Map()))
    days.set(day, (days.get(day) ?? 0) + ms)

    // A running entry has no endTime; credit it up to its banked duration so
    // the day's clock span never claims more than was actually tracked.
    const start = msOrZero(e.startTime)
    const end = e.endTime ? msOrZero(e.endTime) : start + ms
    let spans = spanPerTask.get(e.taskId)
    if (!spans) spanPerTask.set(e.taskId, (spans = new Map()))
    const prev = spans.get(day)
    spans.set(day, prev ? [Math.min(prev[0], start), Math.max(prev[1], end)] : [start, end])
  }

  return { perTask, spanPerTask }
}

/**
 * Build the SP `AppDataComplete` envelope from a snapshot. Pure: `now` and the
 * snapshot are the only inputs, so the same snapshot always yields the same file.
 */
export function buildSuperProductivityBackup(
  snapshot: BackupSnapshot,
  now: Date = new Date(),
  locale = 'en',
): SpBackup {
  const nowMs = now.getTime()
  const { perTask, spanPerTask } = foldEntries(snapshot.entries)

  const clientById = new Map(snapshot.clients.map((c) => [c.id, c]))
  const workspaceById = new Map(snapshot.workspaces.map((w) => [w.id, w]))
  const linkByTask = new Map((snapshot.links ?? []).map((l) => [l.taskId, l]))

  // --- SP projects: one per client, plus one per workspace that needs a home
  //     for its client-less projects.
  const spProjects = new Map<string, Record<string, unknown>>()
  const projectTaskIds = new Map<string, string[]>()

  const addSpProject = (id: string, title: string, primary: string, isArchived: boolean): void => {
    if (spProjects.has(id)) return
    spProjects.set(id, {
      id,
      title,
      isArchived,
      isHiddenFromMenu: false,
      isEnableBacklog: true,
      taskIds: [],
      backlogTaskIds: [],
      noteIds: [],
      advancedCfg: SP_DEFAULT_ADVANCED_CFG,
      theme: spTheme(primary),
    })
    projectTaskIds.set(id, [])
  }

  for (const c of snapshot.clients) {
    addSpProject(c.id, c.name.trim() || 'Client', color(c.color), c.archived)
  }

  /** Which SP project a project's tasks belong under. */
  const spProjectOfProject = new Map<string, string>()
  for (const p of snapshot.projects) {
    if (p.clientId && clientById.has(p.clientId)) {
      spProjectOfProject.set(p.id, p.clientId)
      continue
    }
    // No client (or a client that is gone): fall back to the workspace project.
    const wsId = workspaceProjectId(p.workspaceId)
    const ws = workspaceById.get(p.workspaceId)
    addSpProject(wsId, ws?.name.trim() || `${APP_NAME}`, color(ws?.color), ws?.archived ?? false)
    spProjectOfProject.set(p.id, wsId)
  }

  // --- SP sections: one per project.
  const sectionTaskIds = new Map<string, string[]>()
  const spSections: Record<string, unknown>[] = []
  for (const p of snapshot.projects) {
    const contextId = spProjectOfProject.get(p.id)
    if (!contextId) continue
    sectionTaskIds.set(p.id, [])
    spSections.push({
      id: p.id,
      contextId,
      contextType: 'PROJECT',
      title: p.name.trim() || 'Project',
      isExpanded: true,
      taskIds: sectionTaskIds.get(p.id) as string[],
    })
  }

  // --- SP tasks. A task whose project vanished has no SP project to live under
  //     and would fail SP's "task without project or tag" check, so it is dropped.
  const spTasks: Record<string, unknown>[] = []
  for (const t of snapshot.tasks) {
    const spProjectId = spProjectOfProject.get(t.projectId)
    if (!spProjectId) continue

    const days = perTask.get(t.id)
    const timeSpentOnDay = days ? Object.fromEntries([...days].sort()) : {}
    const timeSpent = Object.values(timeSpentOnDay).reduce((a, b) => a + b, 0)

    // Deliberately not SP's own issueType/issueId: those name an issueProvider
    // this file does not contain, which would leave SP polling an integration
    // that was never set up. A key SP does not know is ignored by SP and read
    // back by our importer, so the link survives a round trip without a single
    // request to Linear or GitHub.
    const link = linkByTask.get(t.id)

    spTasks.push({
      id: t.id,
      projectId: spProjectId,
      title: t.title.trim() || 'Untitled',
      isDone: t.done,
      ...(t.dueDate ? { dueDay: t.dueDate } : {}),
      ...(t.done ? { doneOn: msOrZero(t.updatedAt) || nowMs } : {}),
      notes: snapshot.descriptions.get(t.id) ?? '',
      timeSpentOnDay,
      timeSpent,
      timeEstimate: (t.estimateMinutes ?? 0) * 60_000,
      created: msOrZero(t.createdAt) || nowMs,
      modified: msOrZero(t.updatedAt) || nowMs,
      // Known gap: tags (Task.tagIds) are not carried by this backup format.
      // This always writes an empty array and superProductivityImport.ts reads
      // none back. Saved views and invoice export records are not carried
      // either, so a restore from this file loses all three.
      tagIds: [],
      subTaskIds: [],
      attachments: [],
      ...(link
        ? {
            trackerIssue: {
              source: link.source,
              externalId: link.externalId,
              identifier: link.identifier,
              url: link.url,
            },
          }
        : {}),
    })

    // Listed on the project (SP's ordered task list) and on the section that
    // groups it, which is the pairing our own importer reads back.
    projectTaskIds.get(spProjectId)?.push(t.id)
    sectionTaskIds.get(t.projectId)?.push(t.id)
  }

  for (const [id, taskIds] of projectTaskIds) {
    ;(spProjects.get(id) as Record<string, unknown>).taskIds = taskIds
  }

  // --- SP work-day clock spans, keyed by SP project then day.
  const timeTrackingProject: Record<string, Record<string, { s: number; e: number }>> = {}
  for (const t of snapshot.tasks) {
    const spProjectId = spProjectOfProject.get(t.projectId)
    const spans = spanPerTask.get(t.id)
    if (!spProjectId || !spans) continue
    const byDay = (timeTrackingProject[spProjectId] ??= {})
    for (const [day, [s, e]] of spans) {
      const prev = byDay[day]
      byDay[day] = prev ? { s: Math.min(prev.s, s), e: Math.max(prev.e, e) } : { s, e }
    }
  }

  const projectList = [...spProjects.values()]

  return {
    timestamp: nowMs,
    lastUpdate: nowMs,
    crossModelVersion: SP_CROSS_MODEL_VERSION,
    breaks: finishedBreaks(snapshot.breaks ?? []),
    data: {
      task: store(spTasks as { id: string }[]),
      project: store(projectList as { id: string }[]),
      section: store(spSections as { id: string }[]),
      tag: store([spTodayTag(nowMs)] as { id: string }[]),
      note: { ...emptyStore(), todayOrder: [] },
      issueProvider: emptyStore(),
      metric: emptyStore(),
      simpleCounter: emptyStore(),
      taskRepeatCfg: emptyStore(),
      planner: { days: {} },
      boards: { boardCfgs: [] },
      // Archived projects are hidden from SP's menu but must stay in `project`
      // so their tasks keep a valid projectId.
      menuTree: {
        projectTree: projectList
          .filter((p) => !p.isArchived)
          .map((p) => ({ k: 'p', id: p.id as string, projectId: p.id as string })),
        tagTree: [],
      },
      timeTracking: { project: timeTrackingProject, tag: {} },
      pluginUserData: [],
      pluginMetadata: [],
      reminders: [],
      // Tasks are never archived here, so everything stays live and both tiers are empty.
      archiveYoung: emptyArchive(),
      archiveOld: emptyArchive(),
      globalConfig: spDefaultGlobalConfig(locale),
    },
  }
}

/** Finished breaks only: a running one has no end to restore yet. */
function finishedBreaks(breaks: Break[]): BackupBreak[] {
  return breaks.flatMap((b) =>
    b.endTime ? [{ startTime: b.startTime, endTime: b.endTime, note: b.note }] : [],
  )
}

/** Read the repository and serialize it as an SP backup document. */
export async function createSuperProductivityBackup(
  repo: Repository,
  now: Date = new Date(),
  locale = 'en',
): Promise<SpBackup> {
  return buildSuperProductivityBackup(await collectBackupSnapshot(repo), now, locale)
}
