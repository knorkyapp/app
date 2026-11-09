// What an import will add, and which of the workspace's clients and projects
// it writes into, worked out before anything is written: the account's plan
// is asked about the whole import at once (src/stores/plan.ts, guardImport).

import type { Repository } from '@/storage/Repository'
import { loadImportMatch } from './importMatch'
import type { ImportPlan } from './superProductivityImport'

export interface ImportPreview {
  workspaceId: string
  newClients: number
  newProjects: number
  newTasks: number
  /** Clients already here that get a new project. */
  existingClientIds: string[]
  /** Projects already here that get tasks, time or links. */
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
  for (const t of plan.tasks) {
    if (!projectId.has(t.projectKey)) continue
    const pid = projectId.get(t.projectKey) ?? null
    if (pid === null) {
      newTasks++
      continue
    }
    existingProjects.add(pid)
    if (!match.task(pid, t.title, linkByTask.get(t.key))) newTasks++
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
