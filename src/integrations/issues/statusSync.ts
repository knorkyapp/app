// Reads the trackers' states of the issues linked to open tasks, for the
// badges, and stores the ones that changed.
//
// Only the open tasks of what is on screen — the selected client's projects,
// or the selected loose project — are asked about: a done task's badge is not
// looked at, and a client nobody has open can wait until somebody does. Each
// tracker is asked in as few requests as it allows (see linearStatuses.ts and
// githubStatuses.ts). A change is written to the link row, which syncs and is
// kept in the change log like any other edit: that is the record of what a
// status sync changed.

import type {
  IssueSource,
  Repository,
  TaskLink,
  TaskLinkStatusChange,
  TaskLinkStatusUpdate,
} from '@/storage/Repository'
import type { StatusReport } from './statusReport'
import type { GithubStatusQuery, GithubStatusResult } from './githubStatuses'

/** How each tracker is asked; null when it is not to be (off, or not connected). */
export interface StatusSources {
  linear: ((ids: string[]) => Promise<StatusReport[]>) | null
  github: ((queries: GithubStatusQuery[]) => Promise<GithubStatusResult>) | null
}

/** When this device last checked each GitHub issue: the start of its search
 *  window. Device-local; another device keeps its own. */
export interface CheckedAtStore {
  load(): Promise<Record<string, string>>
  save(value: Record<string, string>): Promise<void>
}

export interface StatusSyncInput {
  repo: Repository
  /** the projects in scope; their open tasks' links are the ones checked */
  projectIds: string[]
  sources: StatusSources
  checkedAt: CheckedAtStore
  now: () => Date
}

export interface StatusSyncOutcome {
  changes: TaskLinkStatusChange[]
  /** a tracker that failed, and why; the others' answers are still stored */
  failures: Partial<Record<IssueSource, unknown>>
}

/** The links of the open tasks in these projects. */
async function linksInScope(repo: Repository, projectIds: string[]): Promise<TaskLink[]> {
  if (projectIds.length === 0) return []
  const open = new Set<string>()
  for (const projectId of projectIds) {
    for (const task of await repo.listTasks({ projectId, includeDone: false })) {
      if (!task.done) open.add(task.id)
    }
  }
  if (open.size === 0) return []
  return (await repo.listTaskLinks()).filter((l) => open.has(l.taskId))
}

export async function syncIssueStatuses(input: StatusSyncInput): Promise<StatusSyncOutcome> {
  const { repo, sources } = input
  const failures: StatusSyncOutcome['failures'] = {}
  const links = await linksInScope(repo, input.projectIds)
  const of = (source: IssueSource) => links.filter((l) => l.source === source)
  const updates: TaskLinkStatusUpdate[] = []
  // saved only once the states it vouches for are stored
  let checked: Record<string, string> | null = null

  const linear = of('linear')
  if (sources.linear && linear.length > 0) {
    try {
      const reports = await sources.linear(linear.map((l) => l.externalId))
      updates.push(...reports.map((r) => ({ source: 'linear' as const, ...r })))
    } catch (err) {
      failures.linear = err
    }
  }

  const github = of('github')
  if (sources.github && github.length > 0) {
    try {
      const stored = await input.checkedAt.load()
      // the window opens when the request does: a change made while it runs
      // falls into the next one
      const startedAt = input.now().toISOString()
      const result = await sources.github(
        github.map((l) => ({
          externalId: l.externalId,
          // a state never read (another device linked it, or a new link) is
          // asked about by itself, whatever this device checked before
          checkedAt: l.status === null ? null : (stored[l.externalId] ?? null),
        })),
      )
      updates.push(...result.reports.map((r) => ({ source: 'github' as const, ...r })))
      const next: Record<string, string> = {}
      const linked = new Set(github.map((l) => l.externalId))
      // kept for every linked issue, in scope or not, so switching clients
      // back does not start their windows over; dropped once unlinked
      const allLinked = new Set(
        (await repo.listTaskLinks()).filter((l) => l.source === 'github').map((l) => l.externalId),
      )
      for (const [id, at] of Object.entries(stored)) if (allLinked.has(id)) next[id] = at
      for (const id of result.checked) if (linked.has(id)) next[id] = startedAt
      checked = next
    } catch (err) {
      failures.github = err
    }
  }

  const changes = await repo.setTaskLinkStatuses(updates)
  if (checked) await input.checkedAt.save(checked)
  return { changes, failures }
}
