import { invoke } from '@tauri-apps/api/core'
import type {
  Client,
  ClientUpdate,
  EntryQuery,
  GroupDimension,
  NewClient,
  NewProject,
  NewSavedView,
  NewTag,
  NewTask,
  NewWorkspace,
  Project,
  SavedView,
  Tag,
  Task,
  TaskFilter,
  Workspace,
} from '@/domain/types'
import {
  newClientSchema,
  newInvoiceExportSchema,
  newProjectSchema,
  newSavedViewSchema,
  newTagSchema,
  newTaskSchema,
  newTaskLinkSchema,
  newWorkspaceSchema,
  newEntrySchema,
  entryEditSchema,
} from '@/domain/schemas'
import type {
  EntryPatch,
  IssueSource,
  NewEntry,
  NewInvoiceExport,
  NewTaskLink,
  Repository,
  StoredSavedView,
} from './Repository'

interface SavedViewRow extends Omit<SavedView, 'query' | 'groupBy' | 'mode'> {
  queryJson: string
  groupBy: string
  /** whatever the column holds; the store is what turns it into a ReportMode */
  mode: string
}

const toRow = (v: { query: EntryQuery; groupBy: GroupDimension[] }) => {
  // destructure query/groupBy out before spreading, so the raw EntryQuery/array
  // never rides along beside their stringified forms in the outgoing payload
  const { query, groupBy, ...rest } = v
  return { ...rest, queryJson: JSON.stringify(query), groupBy: groupBy.join(',') }
}

/** Structural conversion only. `null` query means the JSON was unparseable. */
function fromRow(row: SavedViewRow): StoredSavedView {
  let query: unknown = null
  try {
    query = JSON.parse(row.queryJson)
  } catch {
    query = null // malformed JSON must not throw out of a list call
  }
  // defensive in the same spirit as the queryJson fallback above: a row that
  // isn't shaped as expected must not throw out of a list call either
  const groupBy = typeof row.groupBy === 'string' ? row.groupBy.split(',').filter(Boolean) : []
  // list the fields explicitly rather than `{ ...row, query, groupBy }`, so
  // queryJson never rides along beside the parsed `query` on the returned value
  const { id, workspaceId, name, mode, sortOrder, createdAt, updatedAt, deletedAt } = row
  return {
    id,
    workspaceId,
    name,
    mode,
    sortOrder,
    createdAt,
    updatedAt,
    deletedAt,
    query,
    groupBy,
  }
}

/**
 * Desktop adapter: validates input with the shared Zod schemas (single source of
 * truth for input rules), then forwards each call to a Rust Tauri command. The Rust
 * side owns persistence and business invariants (single running timer, billing).
 */
export function createDesktopAdapter(): Repository {
  return {
    listWorkspaces: () => invoke('list_workspaces'),
    listAllWorkspaces: () => invoke('list_all_workspaces'),
    createWorkspace: async (input: NewWorkspace) =>
      invoke('create_workspace', { input: newWorkspaceSchema.parse(input) }),
    updateWorkspace: (workspace: Workspace, baseline: Workspace) =>
      invoke('update_workspace', { workspace, baseline }),
    archiveWorkspace: (id: string) => invoke('archive_workspace', { id }),
    deleteWorkspace: (id: string) => invoke('delete_workspace', { id }),

    listClients: () => invoke('list_clients'),
    listAllClients: () => invoke('list_all_clients'),
    createClient: async (input: NewClient) =>
      invoke('create_client', { input: newClientSchema.parse(input) }),
    updateClient: (client: ClientUpdate, baseline: Client) =>
      invoke('update_client', { client, baseline }),
    archiveClient: (id: string) => invoke('archive_client', { id }),
    deleteClient: (id: string) => invoke('delete_client', { id }),

    listTags: () => invoke('list_tags'),
    listAllTags: () => invoke('list_all_tags'),
    createTag: async (input: NewTag) => invoke('create_tag', { input: newTagSchema.parse(input) }),
    updateTag: (tag: Tag, baseline: Tag) => invoke('update_tag', { tag, baseline }),
    archiveTag: (id: string) => invoke('archive_tag', { id }),
    deleteTag: (id: string) => invoke('delete_tag', { id }),

    listSavedViews: async () => (await invoke<SavedViewRow[]>('list_saved_views')).map(fromRow),
    createSavedView: async (input: NewSavedView) =>
      fromRow(await invoke('create_saved_view', { input: toRow(newSavedViewSchema.parse(input)) })),
    updateSavedView: async (view: SavedView, baseline: SavedView) =>
      fromRow(await invoke('update_saved_view', { view: toRow(view), baseline: toRow(baseline) })),
    deleteSavedView: (id: string) => invoke('delete_saved_view', { id }),

    listInvoiceExports: (clientId?: string) =>
      invoke('list_invoice_exports', { clientId: clientId ?? null }),
    createInvoiceExport: async (input: NewInvoiceExport) =>
      invoke('create_invoice_export', { input: newInvoiceExportSchema.parse(input) }),

    listProjects: () => invoke('list_projects'),
    listAllProjects: () => invoke('list_all_projects'),
    createProject: async (input: NewProject) =>
      invoke('create_project', { input: newProjectSchema.parse(input) }),
    updateProject: (project: Project, baseline: Project) =>
      invoke('update_project', { project, baseline }),
    archiveProject: (id: string) => invoke('archive_project', { id }),

    listTasks: (filter?: TaskFilter) => invoke('list_tasks', { filter: filter ?? null }),
    createTask: async (input: NewTask) =>
      invoke('create_task', { input: newTaskSchema.parse(input) }),
    updateTask: (task: Task, baseline: Task) => invoke('update_task', { task, baseline }),
    updateTasks: (pairs: Array<[Task, Task]>) => invoke('update_tasks', { pairs }),
    setTaskDone: (id: string, done: boolean) => invoke('set_task_done', { id, done }),

    createTaskFromIssue: async (input: NewTask, link: NewTaskLink) =>
      invoke('create_task_from_issue', {
        input: newTaskSchema.parse(input),
        link: newTaskLinkSchema.parse(link),
      }),
    linkTask: (taskId: string, link: NewTaskLink) =>
      invoke('link_task', { taskId, link: newTaskLinkSchema.parse(link) }),
    getTaskLink: (taskId: string) => invoke('get_task_link', { taskId }),
    getTaskLinkByExternal: (source: IssueSource, externalId: string) =>
      invoke('get_task_link_by_external', { source, externalId }),
    listTaskLinks: () => invoke('list_task_links'),

    createEntry: async (input: NewEntry) =>
      invoke('create_entry', { input: newEntrySchema.parse(input) }),
    startTimer: (taskId: string, note: string, deviceId: string) =>
      invoke('start_timer', { taskId, note, deviceId }),
    // `deviceId` defaults to '' when a caller has none to give: it is unread on
    // the Rust side (any device may stop any timer), so an empty string is as
    // valid as a real one. See `stopTimer` in Repository.ts.
    stopTimer: (id: string, durationMs: number, deviceId = '') =>
      invoke('stop_timer', { id, durationMs, deviceId }),
    setEntryDuration: (id: string, durationMs: number, deviceId: string) =>
      invoke('set_entry_duration', { id, durationMs, deviceId }),
    getRunningEntries: () => invoke('get_running_entries'),
    // push-down contract: the Rust command only filters on from/to; the
    // rest of the query is re-applied by the engine, so a wider result is fine.
    listEntries: (query: EntryQuery) => invoke('list_entries', { filter: query }),
    listEntriesByTask: (taskId: string) => invoke('list_entries_by_task', { taskId }),
    updateEntry: async (id: string, patch: EntryPatch, baseline: EntryPatch) =>
      invoke('update_entry', { id, patch: entryEditSchema.parse(patch), baseline }),
    deleteEntry: (id: string) => invoke('delete_entry', { id }),
    claimRunningEntry: (id: string, deviceId: string) =>
      invoke('claim_running_entry', { id, deviceId }),

    search: (query: string) => invoke('search', { query }),

    wipeAllData: () => invoke('wipe_all_data'),
    rebuildDatabase: (force = false) => invoke('rebuild_database', { force }),
  } satisfies Repository as Repository
}
