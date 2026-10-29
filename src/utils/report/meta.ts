import type { Client, Project, Tag, Task, Workspace } from '@/domain/types'
import type { TaskLink } from '@/storage/Repository'
import type { EntryMeta } from './types'

export interface MetaSources {
  workspaces: Workspace[]
  clients: Client[]
  projects: Project[]
  tasks: Task[]
  tags: Tag[]
  /** Optional: a caller with no use for the linked-issue identifier may omit
   *  it; every task then resolves `identifier: null`, same as a task with no
   *  link. */
  taskLinks?: TaskLink[]
}

export interface MetaIndex {
  of(taskId: string): EntryMeta | undefined
}

/**
 * A task resolves only when its whole ancestry does: a project, that
 * project's workspace, and — when the project names one — that client. The
 * stores load projects, clients and workspaces without soft-deleted rows, so
 * a missing ancestor here is a deleted one. Shared by `buildMetaIndex` (the
 * report/invoice path) and `useDashboardStats`'s own `metaOf` (the
 * `/reports/[month]` page and its Lexware export), so the two cannot drift on
 * what "resolves" means — time under a deleted client or workspace must not
 * reach a total or an invoice from either path.
 */
export function ancestryResolves(
  project: Project | null,
  client: Client | null,
  workspace: Workspace | null,
): boolean {
  if (!project || !workspace) return false
  if (project.clientId && !client) return false
  return true
}

/**
 * Resolve every task to its project / client / workspace / tags once, so the
 * engine's hot loops are map lookups rather than repeated array scans.
 */
export function buildMetaIndex(sources: MetaSources): MetaIndex {
  const workspaces = new Map(sources.workspaces.map((w) => [w.id, w]))
  const clients = new Map(sources.clients.map((c) => [c.id, c]))
  const projects = new Map(sources.projects.map((p) => [p.id, p]))
  const tags = new Map(sources.tags.map((t) => [t.id, t]))
  // a task linked in both trackers is named by its first link, as on its card
  const taskLinks = new Map<string, TaskLink>()
  for (const l of sources.taskLinks ?? []) if (!taskLinks.has(l.taskId)) taskLinks.set(l.taskId, l)

  const byTask = new Map<string, EntryMeta>()
  for (const task of sources.tasks) {
    const project = projects.get(task.projectId) ?? null
    const client = project?.clientId ? (clients.get(project.clientId) ?? null) : null
    const workspace = project ? (workspaces.get(project.workspaceId) ?? null) : null

    // `buildReport` counts a task whose ancestry does not resolve as
    // unresolved instead of dropping it silently, which the report shows. (A
    // device that was offline can deliver a live task under a project another
    // device deleted; see "Conflict rules" in docs/sync.md.)
    if (!ancestryResolves(project, client, workspace)) continue

    byTask.set(task.id, {
      task,
      project,
      client,
      workspace,
      // unknown ids are dropped rather than rendered as blanks
      tags: task.tagIds.flatMap((id) => {
        const tag = tags.get(id)
        return tag ? [tag] : []
      }),
      billable: task.billable,
      // the Linear/GitHub issue identifier, used as the invoice item number;
      // null when the task has no linked issue
      identifier: taskLinks.get(task.id)?.identifier ?? null,
    })
  }

  return { of: (taskId) => byTask.get(taskId) }
}
