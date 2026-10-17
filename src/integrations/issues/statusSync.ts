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
import type { LinearStatusReport } from './linearStatuses'
import { carryGithubLinks, type CarriedStore } from './linearGithubLinks'
import type { GithubStatusQuery, GithubStatusResult } from './githubStatuses'

/** How each tracker is asked; null when it is not to be (off, or not connected). */
export interface StatusSources {
  /** with the attached pages when `carried` is given (see linearGithubLinks.ts) */
  linear: ((ids: string[]) => Promise<LinearStatusReport[]>) | null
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
  /** Given, the GitHub pages Linear attached to its issues are linked to their
   *  tasks too; left out, only the states are read. */
  carried?: CarriedStore
}

export interface StatusSyncOutcome {
  changes: TaskLinkStatusChange[]
  /** the GitHub links carried over from Linear */
  linked: TaskLink[]
  /** a tracker that failed, and why; the others' answers are still stored */
  failures: Partial<Record<IssueSource, unknown>>
}

/** The links of the open tasks in these projects, out of all the links. One
 *  query for the open tasks, whatever the number of projects. */
async function linksInScope(
  repo: Repository,
  projectIds: string[],
  all: TaskLink[],
): Promise<TaskLink[]> {
  if (projectIds.length === 0 || all.length === 0) return []
  const projects = new Set(projectIds)
  const open = new Set(
    (await repo.listTasks({ includeDone: false }))
      .filter((t) => !t.done && projects.has(t.projectId))
      .map((t) => t.id),
  )
  return all.filter((l) => open.has(l.taskId))
}

async function askLinear(
  ask: NonNullable<StatusSources['linear']>,
  links: TaskLink[],
): Promise<LinearStatusReport[]> {
  return ask(links.map((l) => l.externalId))
}

/** The GitHub states, and the check times to save once they are stored. What
 *  a failure part-way left behind is kept, and the failure handed back. */
async function askGithub(
  ask: NonNullable<StatusSources['github']>,
  links: TaskLink[],
  all: TaskLink[],
  input: StatusSyncInput,
): Promise<{ updates: TaskLinkStatusUpdate[]; checked: Record<string, string>; error?: unknown }> {
  const stored = await input.checkedAt.load()
  // the window opens when the request does: a change made while it runs
  // falls into the next one
  const startedAt = input.now().toISOString()
  // an issue this device never checked (another device linked it, or a new
  // link) is asked about by itself; so is one linked again since its check,
  // whose new link holds no state yet
  const since = (l: TaskLink) => {
    const at = stored[l.externalId]
    return at !== undefined && at >= l.linkedAt ? at : null
  }
  const result = await ask(links.map((l) => ({ externalId: l.externalId, checkedAt: since(l) })))
  const checked: Record<string, string> = {}
  const linked = new Set(links.map((l) => l.externalId))
  // kept for every linked issue, in scope or not, so switching clients back
  // does not start their windows over; dropped once unlinked
  const allLinked = new Set(all.filter((l) => l.source === 'github').map((l) => l.externalId))
  for (const [id, at] of Object.entries(stored)) if (allLinked.has(id)) checked[id] = at
  for (const id of result.checked) if (linked.has(id)) checked[id] = startedAt
  return {
    updates: result.reports.map((r) => ({ source: 'github' as const, ...r })),
    checked,
    error: result.error,
  }
}

export async function syncIssueStatuses(input: StatusSyncInput): Promise<StatusSyncOutcome> {
  const { repo, sources } = input
  const failures: StatusSyncOutcome['failures'] = {}
  const all = await repo.listTaskLinks()
  const links = await linksInScope(repo, input.projectIds, all)
  const linear = links.filter((l) => l.source === 'linear')
  const github = links.filter((l) => l.source === 'github')

  // the two trackers know nothing of each other: asked at the same time
  const [fromLinear, fromGithub] = await Promise.all([
    sources.linear && linear.length > 0
      ? askLinear(sources.linear, linear).catch((err: unknown) => {
          failures.linear = err
          return []
        })
      : [],
    sources.github && github.length > 0
      ? askGithub(sources.github, github, all, input).catch((error: unknown) => ({
          updates: [],
          checked: null,
          error,
        }))
      : null,
  ])
  if (fromGithub?.error !== undefined) failures.github = fromGithub.error

  const linearUpdates: TaskLinkStatusUpdate[] = fromLinear.map((r) => ({
    source: 'linear',
    externalId: r.externalId,
    status: r.status,
    statusName: r.statusName,
  }))
  const changes = await repo.setTaskLinkStatuses([...linearUpdates, ...(fromGithub?.updates ?? [])])
  // saved only once the states it vouches for are stored
  if (fromGithub?.checked) await input.checkedAt.save(fromGithub.checked)
  let linked: TaskLink[] = []
  if (input.carried && fromLinear.length > 0) {
    linked = await carryGithubLinks({ repo, reports: fromLinear, carried: input.carried }).catch(
      (err: unknown) => {
        // the states are stored all the same; the next sync tries again
        failures.linear ??= err
        return []
      },
    )
  }
  return { changes, linked, failures }
}
