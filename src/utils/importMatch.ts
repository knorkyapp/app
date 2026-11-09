// Finds what an earlier Super Productivity import already wrote, so importing
// a newer backup of the same data merges into it instead of adding a copy.
//
// Nothing stores Super Productivity's own ids, so records are matched by what
// they are: a client by its name, a project by its name under its client, a
// task by its issue or else its title under its project, a day's entry by its
// start. A record renamed or deleted here since the last import is not
// recognised and is added again.

import type { Task, TimeEntry } from '@/domain/types'
import { tracksTime } from '@/domain/taskTypes'
import type { IssueSource, Repository } from '@/storage/Repository'

export interface ImportMatch {
  /** An existing client of the workspace with this name. */
  client(name: string): string | undefined
  /** An existing project of this client with this name. */
  project(clientId: string, name: string): string | undefined
  /**
   * An existing task for this planned one, claimed so no other planned task
   * gets it: two tasks of the same title in a backup stay two tasks.
   */
  task(
    projectId: string,
    title: string,
    issue?: { source: IssueSource; externalId: string },
  ): Task | undefined
}

const nameKey = (name: string) => name.trim().toLocaleLowerCase()
const pairKey = (owner: string, name: string) => `${owner}\u0000${nameKey(name)}`

export async function loadImportMatch(repo: Repository, workspaceId: string): Promise<ImportMatch> {
  const [clients, allProjects, allTasks, allLinks] = await Promise.all([
    repo.listAllClients(),
    repo.listAllProjects(),
    repo.listTasks({ includeDone: true }),
    repo.listTaskLinks(),
  ])
  // Only this workspace counts: importing into another one makes a new copy.
  const projects = allProjects.filter((p) => p.workspaceId === workspaceId)
  const projectIds = new Set(projects.map((p) => p.id))
  // A to-do holds no time, so an import never merges into one.
  const tasks = allTasks.filter((t) => projectIds.has(t.projectId) && tracksTime(t.taskType))
  const taskIds = new Set(tasks.map((t) => t.id))
  const links = allLinks.filter((l) => taskIds.has(l.taskId))
  const clientByName = new Map<string, string>()
  for (const c of clients) {
    if (c.workspaceId === workspaceId && !clientByName.has(nameKey(c.name))) {
      clientByName.set(nameKey(c.name), c.id)
    }
  }
  const projectByName = new Map<string, string>()
  for (const p of projects) {
    if (!p.clientId) continue // an import puts every project under a client
    const key = pairKey(p.clientId, p.name)
    if (!projectByName.has(key)) projectByName.set(key, p.id)
  }
  const taskById = new Map(tasks.map((t) => [t.id, t]))
  // several tasks may hold one issue, in the order they were linked
  const tasksByIssue = new Map<string, string[]>()
  for (const l of links) {
    const key = `${l.source}:${l.externalId}`
    tasksByIssue.set(key, [...(tasksByIssue.get(key) ?? []), l.taskId])
  }
  const linkedTasks = new Set(links.map((l) => l.taskId))
  const tasksByTitle = new Map<string, Task[]>()
  for (const t of tasks) {
    const key = pairKey(t.projectId, t.title)
    tasksByTitle.set(key, [...(tasksByTitle.get(key) ?? []), t])
  }
  const claimed = new Set<string>()

  function claim(task: Task | undefined): Task | undefined {
    if (!task || claimed.has(task.id)) return undefined
    claimed.add(task.id)
    return task
  }

  return {
    client: (name) => clientByName.get(nameKey(name)),
    project: (clientId, name) => projectByName.get(pairKey(clientId, name)),
    task(projectId, title, issue) {
      // the issue wins: it names the task wherever it has been moved since.
      // Of several holding it, one not matched yet, the same title first.
      const ids = issue ? (tasksByIssue.get(`${issue.source}:${issue.externalId}`) ?? []) : []
      if (ids.length) {
        // one not here (a to-do) matches nothing: the import makes a new task
        const open = ids
          .map((id) => taskById.get(id))
          .filter((t): t is Task => t !== undefined && !claimed.has(t.id))
        return claim(open.find((t) => t.title === title) ?? open[0])
      }
      const sameTitle = tasksByTitle.get(pairKey(projectId, title)) ?? []
      // a task linked to another issue is another task, whatever its title
      return claim(sameTitle.find((t) => !claimed.has(t.id) && !(issue && linkedTasks.has(t.id))))
    },
  }
}

/** A task's entries by start, to find the day entries an earlier import wrote. */
export async function entriesByStart(
  repo: Repository,
  taskId: string,
): Promise<Map<number, TimeEntry>> {
  const entries = await repo.listEntriesByTask(taskId)
  return new Map(entries.map((e) => [Date.parse(e.startTime), e]))
}
