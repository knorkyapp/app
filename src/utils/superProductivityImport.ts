// Import a Super Productivity (SP) backup/export.
//
// SP Project  -> Client
// SP Section  -> Project (under that client)
// SP Task     -> Task (under its section's project, else a fallback
//                project named after the client)
// SP timeSpentOnDay { date: ms } -> one finished time entry per day
// SP issueType/issueId -> task link (Linear/GitHub provenance)
//
// parseSuperProductivity is pure (no I/O) so it can be unit-tested; applyImportPlan
// (./applyImportPlan) is the Repository writer.

import type { IssueSource, Repository } from '@/storage/Repository'
import { applyImportPlan, type ImportCheck } from './applyImportPlan'
import { breakEditSchema } from '@/domain/schemas'
import { isDueDate } from '@/utils/dueDate'

const DEFAULT_COLOR = '#3257e8'
const ENTRY_START_HOUR = '09:00:00' // synthesized local start time for day totals

interface EntityStore<T> {
  ids: string[]
  entities: Record<string, T>
}
interface SpProject {
  id: string
  title?: string
  isArchived?: boolean
  theme?: { primary?: string }
}
interface SpSection {
  id: string
  title?: string
  contextId?: string
  contextType?: string
  taskIds?: string[]
}
interface SpTask {
  id: string
  title?: string
  projectId?: string
  isDone?: boolean
  /** The day it is due, YYYY-MM-DD (SP's dueDay). */
  dueDay?: string | null
  timeSpentOnDay?: Record<string, number>
  // set on tasks SP created from an issue provider
  issueType?: string
  issueId?: string | number
  issueProviderId?: string
  // our own field, written by superProductivityExport: SP's task model has
  // no room for the identifier and url, and SP ignores keys it does not know
  trackerIssue?: { source?: string; externalId?: string; identifier?: string; url?: string }
}
interface SpIssueProvider {
  id: string
  issueProviderKey?: string
  // GitHub keeps the repository on the provider; newer SP versions moved plugin
  // providers' settings into pluginConfig, so both places are read
  repoFullname?: string
  pluginConfig?: { repoFullname?: string }
}

export interface PlannedClient {
  key: string
  name: string
  color: string
}
export interface PlannedProject {
  key: string
  clientKey: string
  name: string
  color: string
}
export interface PlannedTask {
  key: string
  projectKey: string
  title: string
  done: boolean
  /** A real day YYYY-MM-DD, or null: anything else SP holds there is dropped. */
  dueDate: string | null
}
/**
 * An issue a task came from. SP keeps only the provider's opaque key (a UUID for
 * Linear) and never the human identifier or the URL, so for a real SP backup
 * those two are absent and have to be resolved from the provider first — see
 * `LinkResolver`. A backup this app wrote itself carries them, and needs no
 * network round trip to restore its links.
 */
export interface PlannedLink {
  taskKey: string
  source: IssueSource
  externalId: string
  identifier?: string
  url?: string
}
export interface PlannedEntry {
  taskKey: string
  startTime: string
  endTime: string
}
export interface PlannedBreak {
  startTime: string
  endTime: string
  note: string
}
export interface ImportPlan {
  clients: PlannedClient[]
  projects: PlannedProject[]
  tasks: PlannedTask[]
  entries: PlannedEntry[]
  links: PlannedLink[]
  breaks: PlannedBreak[]
}
/** What an import added. A record an earlier import already wrote is merged
 *  into, not counted. */
export interface ImportSummary {
  clients: number
  projects: number
  tasks: number
  /** day entries added, or lengthened because the backup has more time */
  entries: number
  /** issue links written with their identifier and url */
  links: number
  /** issue links written with only the tracker's id: the rest is fetched once
   *  the tracker is connected */
  linksPending: number
  /** issues SP referenced that were not linked (the issue no longer exists) */
  linksSkipped: number
}

function normalizeColor(c: unknown): string {
  return typeof c === 'string' && /^#[0-9a-fA-F]{6}$/.test(c) ? c.toLowerCase() : DEFAULT_COLOR
}

function storeValues<T>(store: EntityStore<T> | undefined): T[] {
  if (!store || !Array.isArray(store.ids) || typeof store.entities !== 'object') return []
  return store.ids.map((id) => store.entities[id]).filter((e): e is T => e != null)
}

/** Synthesize a finished entry for `ms` worked on local `date` (YYYY-MM-DD). */
function dayEntry(taskKey: string, date: string, ms: number): PlannedEntry | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !(ms > 0)) return null
  const startMs = Date.parse(`${date}T${ENTRY_START_HOUR}`)
  if (Number.isNaN(startMs)) return null
  return {
    taskKey,
    startTime: new Date(startMs).toISOString(),
    endTime: new Date(startMs + ms).toISOString(),
  }
}

/**
 * Map a parsed SP backup object into an ImportPlan. Throws a friendly error if the
 * object is not a recognizable SP export.
 */
export function parseSuperProductivity(raw: unknown): ImportPlan {
  const data = (raw as { data?: Record<string, unknown> })?.data
  if (!data || typeof data !== 'object') {
    throw new Error('Not a Super Productivity export (missing "data").')
  }

  const projects = storeValues<SpProject>(data.project as EntityStore<SpProject>)
  const sections = storeValues<SpSection>(data.section as EntityStore<SpSection>)
  const issueProviders = storeValues<SpIssueProvider>(
    data.issueProvider as EntityStore<SpIssueProvider>,
  )
  // live tasks + both archives (most done tasks + their time live in the archives)
  const tasks = [
    ...storeValues<SpTask>(data.task as EntityStore<SpTask>),
    ...storeValues<SpTask>((data.archiveYoung as { task?: EntityStore<SpTask> })?.task),
    ...storeValues<SpTask>((data.archiveOld as { task?: EntityStore<SpTask> })?.task),
  ]
  if (projects.length === 0 && tasks.length === 0) {
    throw new Error('Not a Super Productivity export (no projects or tasks).')
  }

  const projectById = new Map(projects.map((p) => [p.id, p]))
  // taskId -> sectionId (sections own the relationship)
  const sectionOfTask = new Map<string, string>()
  const sectionById = new Map<string, SpSection>()
  for (const s of sections) {
    if (s.contextType !== 'PROJECT') continue
    sectionById.set(s.id, s)
    for (const tid of s.taskIds ?? []) sectionOfTask.set(tid, s.id)
  }

  const clients: PlannedClient[] = []
  const clientKeys = new Set<string>()
  const projectsOut: PlannedProject[] = []
  const projectKeys = new Set<string>()
  const tasksOut: PlannedTask[] = []
  const entriesOut: PlannedEntry[] = []
  const linksOut: PlannedLink[] = []
  const providerById = new Map(issueProviders.map((p) => [p.id, p]))

  const colorOf = (projId: string) => normalizeColor(projectById.get(projId)?.theme?.primary)

  function ensureClient(projId: string): boolean {
    const p = projectById.get(projId)
    if (!p || p.isArchived) return false
    if (!clientKeys.has(projId)) {
      clientKeys.add(projId)
      clients.push({
        key: projId,
        name: (p.title ?? '').trim() || 'Imported',
        color: colorOf(projId),
      })
    }
    return true
  }

  function ensureSectionProject(secId: string): string | null {
    const s = sectionById.get(secId)
    if (!s || !s.contextId || !ensureClient(s.contextId)) return null
    if (!projectKeys.has(secId)) {
      projectKeys.add(secId)
      projectsOut.push({
        key: secId,
        clientKey: s.contextId,
        name: (s.title ?? '').trim() || 'Section',
        color: colorOf(s.contextId),
      })
    }
    return secId
  }

  /**
   * The task link an SP task's issue fields describe, or null. SP's `issueId`
   * is the provider's own key: for Linear that is already what we store,
   * while GitHub numbers issues per repository, so the repository (kept on the
   * provider, not the task) has to be prepended to make it unambiguous.
   */
  function plannedLink(t: SpTask): PlannedLink | null {
    const own = t.trackerIssue
    if (own?.externalId && own.identifier && own.url) {
      if (own.source === 'linear' || own.source === 'github') {
        return {
          taskKey: t.id,
          source: own.source,
          externalId: own.externalId,
          identifier: own.identifier,
          url: own.url,
        }
      }
    }
    const issueId = typeof t.issueId === 'number' ? String(t.issueId) : (t.issueId ?? '')
    if (!issueId) return null
    const type = (t.issueType ?? '').toUpperCase()
    if (type === 'LINEAR') return { taskKey: t.id, source: 'linear', externalId: issueId }
    if (type === 'GITHUB') {
      const provider = t.issueProviderId ? providerById.get(t.issueProviderId) : undefined
      const repo = provider?.repoFullname ?? provider?.pluginConfig?.repoFullname
      // without the repository there is no key to fetch the issue by again
      if (!repo) return null
      return { taskKey: t.id, source: 'github', externalId: `${repo}#${issueId}` }
    }
    return null
  }

  function ensureFallbackProject(projId: string): string {
    const key = `fallback:${projId}`
    if (!projectKeys.has(key)) {
      projectKeys.add(key)
      const name = (projectById.get(projId)?.title ?? '').trim() || 'Imported'
      projectsOut.push({ key, clientKey: projId, name, color: colorOf(projId) })
    }
    return key
  }

  for (const t of tasks) {
    const projId = t.projectId
    if (!projId || !ensureClient(projId)) continue

    const secId = sectionOfTask.get(t.id)
    const section = secId ? sectionById.get(secId) : undefined
    // only honor the section if it belongs to this task's project
    let projectKey: string | null = null
    if (section && section.contextId === projId) projectKey = ensureSectionProject(secId as string)
    if (!projectKey) projectKey = ensureFallbackProject(projId)

    tasksOut.push({
      key: t.id,
      projectKey,
      title: (t.title ?? '').trim() || 'Untitled',
      done: !!t.isDone,
      dueDate: typeof t.dueDay === 'string' && isDueDate(t.dueDay) ? t.dueDay : null,
    })

    // two SP tasks for one issue both keep it: an issue may be linked to several tasks
    const link = plannedLink(t)
    if (link) linksOut.push(link)

    for (const [date, ms] of Object.entries(t.timeSpentOnDay ?? {})) {
      const e = dayEntry(t.id, date, ms)
      if (e) entriesOut.push(e)
    }
  }

  return {
    clients,
    projects: projectsOut,
    tasks: tasksOut,
    entries: entriesOut,
    links: linksOut,
    breaks: parseBreaks((raw as { breaks?: unknown }).breaks),
  }
}

/**
 * Our own backups carry breaks beside SP's `data`; SP's files have none. A
 * break that is malformed or does not end after it starts is left out, as a
 * day with no time is.
 */
function parseBreaks(raw: unknown): PlannedBreak[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap((b) => {
    const parsed = breakEditSchema.safeParse(b)
    if (!parsed.success || parsed.data.endTime === null) return []
    const { startTime, endTime, note } = parsed.data
    return [{ startTime, endTime, note }]
  })
}

/** What a link resolver can tell about one issue. */
export type LinkLookup =
  /** found: the details to store */
  | { identifier: string; url: string }
  /** the tracker says the issue no longer exists: the task imports unlinked */
  | 'gone'
  /** not known now (no credential, offline): the link waits with its id only */
  | null

/**
 * Looks up the identifier and URL of a planned link. The import passes one
 * built from the live providers; tests pass a stub.
 */
export type LinkResolver = (link: PlannedLink) => Promise<LinkLookup>

/**
 * Told after every record the import has handled — written or skipped — so a
 * progress bar can count up to `total`. Called once with 0 before the first.
 */
export type ImportProgress = (done: number, total: number) => void

/** Parse + write a Super Productivity export in one step. */
export async function importSuperProductivity(
  repo: Repository,
  raw: unknown,
  workspaceId: string,
  resolveLink?: LinkResolver,
  onProgress?: ImportProgress,
  beforeWrite?: ImportCheck,
): Promise<ImportSummary> {
  const plan = parseSuperProductivity(raw)
  return applyImportPlan(repo, plan, workspaceId, resolveLink, onProgress, beforeWrite)
}
