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
// is the thin Repository writer.

import type { IssueSource, Repository } from '@/storage/Repository'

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
export interface ImportPlan {
  clients: PlannedClient[]
  projects: PlannedProject[]
  tasks: PlannedTask[]
  entries: PlannedEntry[]
  links: PlannedLink[]
}
export interface ImportSummary {
  clients: number
  projects: number
  tasks: number
  entries: number
  /** issue links written */
  links: number
  /** issues SP referenced that could not be linked (no token, gone, duplicate) */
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
  // one issue maps to one task; if SP has two tasks for the same issue only the
  // first can carry the link, so claiming it here keeps the write from failing
  const claimedIssues = new Set<string>()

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
    })

    const link = plannedLink(t)
    if (link) {
      const claim = `${link.source}:${link.externalId}`
      if (!claimedIssues.has(claim)) {
        claimedIssues.add(claim)
        linksOut.push(link)
      }
    }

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
  }
}

/**
 * Turns a planned link into the identifier and URL we store, or null when
 * the issue cannot be resolved (no credential, deleted upstream, offline). The
 * import passes one built from the live providers; tests pass a stub.
 */
export type LinkResolver = (
  link: PlannedLink,
) => Promise<{ identifier: string; url: string } | null>

/**
 * Told after every record the import has handled — written or skipped — so a
 * progress bar can count up to `total`. Called once with 0 before the first.
 */
export type ImportProgress = (done: number, total: number) => void

/** Write an ImportPlan to the repository, returning how many of each were created. */
export async function applyImportPlan(
  repo: Repository,
  plan: ImportPlan,
  workspaceId: string,
  resolveLink?: LinkResolver,
  onProgress?: ImportProgress,
): Promise<ImportSummary> {
  const total = plan.clients.length + plan.projects.length + plan.tasks.length + plan.entries.length
  let done = 0
  // Let the page draw the bar now and then: an import that never waits on
  // real I/O (the in-memory demo) would otherwise run without one repaint.
  let lastPaint = performance.now()
  const step = async () => {
    onProgress?.(++done, total)
    if (onProgress && performance.now() - lastPaint > 50) {
      await new Promise((r) => setTimeout(r, 0))
      lastPaint = performance.now()
    }
  }
  onProgress?.(0, total)

  const clientId = new Map<string, string>()
  for (const c of plan.clients) {
    const created = await repo.createClient({ name: c.name, color: c.color, workspaceId })
    clientId.set(c.key, created.id)
    await step()
  }
  const projectId = new Map<string, string>()
  for (const p of plan.projects) {
    const cid = clientId.get(p.clientKey)
    if (!cid) {
      await step()
      continue
    }
    const created = await repo.createProject({
      name: p.name,
      color: p.color,
      clientId: cid,
      workspaceId,
    })
    projectId.set(p.key, created.id)
    await step()
  }
  const linkByTask = new Map(plan.links.map((l) => [l.taskKey, l]))
  const taskId = new Map<string, string>()
  let links = 0
  let linksSkipped = 0
  for (const t of plan.tasks) {
    const pid = projectId.get(t.projectKey)
    if (!pid) {
      await step()
      continue
    }
    const input = { projectId: pid, title: t.title }
    const link = linkByTask.get(t.key)
    let created = null
    if (link && (resolveLink || (link.identifier && link.url))) {
      // A task that cannot be linked is still a task worth importing, so every
      // failure here (unresolvable issue, an issue a previous import already
      // linked) falls through to a plain task rather than aborting the import.
      try {
        const resolved =
          link.identifier && link.url
            ? { identifier: link.identifier, url: link.url }
            : await resolveLink?.(link)
        if (resolved) {
          created = await repo.createTaskFromIssue(input, {
            source: link.source,
            externalId: link.externalId,
            ...resolved,
          })
          links++
        }
      } catch {
        created = null
      }
    }
    if (!created) {
      if (link) linksSkipped++
      created = await repo.createTask(input)
    }
    taskId.set(t.key, created.id)
    if (t.done) await repo.setTaskDone(created.id, true)
    await step()
  }
  let entries = 0
  for (const e of plan.entries) {
    const tid = taskId.get(e.taskKey)
    if (tid) {
      await repo.createEntry({ taskId: tid, startTime: e.startTime, endTime: e.endTime })
      entries++
    }
    await step()
  }
  return {
    clients: clientId.size,
    projects: projectId.size,
    tasks: taskId.size,
    entries,
    links,
    linksSkipped,
  }
}

/** Parse + write a Super Productivity export in one step. */
export async function importSuperProductivity(
  repo: Repository,
  raw: unknown,
  workspaceId: string,
  resolveLink?: LinkResolver,
  onProgress?: ImportProgress,
): Promise<ImportSummary> {
  return applyImportPlan(repo, parseSuperProductivity(raw), workspaceId, resolveLink, onProgress)
}
