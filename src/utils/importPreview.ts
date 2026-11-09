// What an import will add, and which of the workspace's clients and projects
// it writes into, worked out before anything is written: the account's plan
// is asked about the whole import at once (src/stores/plan.ts, guardImport).

import type { Task } from '@/domain/types'
import type { Repository } from '@/storage/Repository'
import { entriesByStart, loadImportMatch } from './importMatch'
import type { ImportPlan, PlannedEntry, PlannedLink, PlannedTask } from './superProductivityImport'

export interface ImportPreview {
  workspaceId: string
  newClients: number
  newProjects: number
  newTasks: number
  /** Clients already here that get a new project. */
  existingClientIds: string[]
  /** Projects already here that get a new task, or whose tasks get time, a link or a done mark. */
  existingProjectIds: string[]
}

/**
 * Matches the plan the way `applyImportPlan` does (./importMatch), on a match
 * of its own: matching a task claims it, and the write must find it again.
 */
export async function previewImport(
  repo: Repository,
  plan: ImportPlan,
  workspaceId: string,
): Promise<ImportPreview> {
  const match = await loadImportMatch(repo, workspaceId)
  const existingClients = new Set<string>()
  const existingProjects = new Set<string>()
  let newClients = 0
  let newProjects = 0
  let newTasks = 0

  // per planned key: the id already here, or null for one the import adds
  const clientId = new Map<string, string | null>()
  for (const c of plan.clients) {
    const id = match.client(c.name) ?? null
    if (id === null) newClients++
    clientId.set(c.key, id)
  }
  const projectId = new Map<string, string | null>()
  for (const p of plan.projects) {
    if (!clientId.has(p.clientKey)) continue
    const cid = clientId.get(p.clientKey) ?? null
    const id = cid === null ? null : (match.project(cid, p.name) ?? null)
    if (id === null) {
      newProjects++
      if (cid !== null) existingClients.add(cid)
    }
    projectId.set(p.key, id)
  }
  const linkByTask = new Map(plan.links.map((l) => [l.taskKey, l]))
  const entriesByTask = new Map<string, PlannedEntry[]>()
  for (const e of plan.entries) {
    entriesByTask.set(e.taskKey, [...(entriesByTask.get(e.taskKey) ?? []), e])
  }
  for (const t of plan.tasks) {
    if (!projectId.has(t.projectKey)) continue
    const pid = projectId.get(t.projectKey) ?? null
    const link = linkByTask.get(t.key)
    const existing = pid === null ? undefined : match.task(pid, t.title, link)
    if (!existing) {
      newTasks++
      if (pid !== null) existingProjects.add(pid)
      continue
    }
    // matched by its issue, the task may sit in another project by now: that one is written
    const entries = entriesByTask.get(t.key) ?? []
    if (await mergeWrites(repo, existing, t, link, entries))
      existingProjects.add(existing.projectId)
  }

  return {
    workspaceId,
    newClients,
    newProjects,
    newTasks,
    existingClientIds: [...existingClients],
    existingProjectIds: [...existingProjects],
  }
}

/** Whether merging into `existing` writes anything, as `applyImportPlan`'s merge does. */
async function mergeWrites(
  repo: Repository,
  existing: Task,
  t: PlannedTask,
  link: PlannedLink | undefined,
  entries: PlannedEntry[],
): Promise<boolean> {
  if (t.done && !existing.done) return true
  if (link && !(await repo.getTaskLink(existing.id))) return true
  if (entries.length === 0) return false
  const known = await entriesByStart(repo, existing.id)
  return entries.some((e) => {
    const same = known.get(Date.parse(e.startTime))
    if (!same) return true // a new day entry
    return !!same.endTime && Date.parse(e.endTime) > Date.parse(same.endTime) // lengthened
  })
}
