import type { LocationQuery } from 'vue-router'
import type { Client, Project } from '@/domain/types'

/**
 * What the Reports page adds up: a workspace, a client and a project, each
 * null for "All". It lives in the page's address (`?workspace=&client=&project=`),
 * so Back, reload and bookmarks keep it.
 */
export interface ReportScope {
  workspaceId: string | null
  clientId: string | null
  projectId: string | null
}

export const ALL_SCOPE: ReportScope = Object.freeze({
  workspaceId: null,
  clientId: null,
  projectId: null,
})

/** One client, or everything for null: what the per-client callers ask for. */
export function clientScope(clientId: string | null): ReportScope {
  return { ...ALL_SCOPE, clientId }
}

// the first non-empty string of a query value; a repeated key keeps its first
function firstOf(value: LocationQuery[string] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value
  return typeof first === 'string' && first !== '' ? first : null
}

export function scopeFromQuery(query: LocationQuery): ReportScope {
  return {
    workspaceId: firstOf(query.workspace),
    clientId: firstOf(query.client),
    projectId: firstOf(query.project),
  }
}

export function scopeToQuery(scope: ReportScope): Record<string, string> {
  const query: Record<string, string> = {}
  if (scope.workspaceId) query.workspace = scope.workspaceId
  if (scope.clientId) query.client = scope.clientId
  if (scope.projectId) query.project = scope.projectId
  return query
}

/**
 * The scope as the data says it must be: a project's own client and workspace
 * win over the address's, as does a client's workspace. An id not found (not
 * loaded yet, or gone) is kept as it is: dropping it during a cold load would
 * turn a bookmarked client into "All".
 */
export function normalizeScope(
  scope: ReportScope,
  projects: ReadonlyMap<string, Project>,
  clients: ReadonlyMap<string, Client>,
): ReportScope {
  const project = scope.projectId ? projects.get(scope.projectId) : undefined
  if (project) {
    return { workspaceId: project.workspaceId, clientId: project.clientId, projectId: project.id }
  }
  const client = scope.clientId ? clients.get(scope.clientId) : undefined
  if (client) return { ...scope, workspaceId: client.workspaceId }
  return scope
}

/** Does time on this project count? An unknown project counts only under "All". */
export function projectInScope(scope: ReportScope, project: Project | undefined): boolean {
  if (!project) return !scope.workspaceId && !scope.clientId && !scope.projectId
  if (scope.workspaceId && project.workspaceId !== scope.workspaceId) return false
  if (scope.clientId && project.clientId !== scope.clientId) return false
  if (scope.projectId && project.id !== scope.projectId) return false
  return true
}

/** The app's current client and project tab, or project without a client. */
export interface ViewSelection {
  selectedClientId: string | null
  selectedProjectId: 'all' | string
  selectedLooseProjectId: string | null
}

/** What is open in the task list, as a report scope: where its Reports button leads. */
export function scopeOfView(view: ViewSelection): ReportScope {
  if (view.selectedLooseProjectId) return { ...ALL_SCOPE, projectId: view.selectedLooseProjectId }
  if (!view.selectedClientId) return ALL_SCOPE
  return {
    ...ALL_SCOPE,
    clientId: view.selectedClientId,
    projectId: view.selectedProjectId === 'all' ? null : view.selectedProjectId,
  }
}

/** The "All" choice in each of the Reports page's boxes. */
export const ALL_ID = '__all__'

export type ScopeBox = 'workspace' | 'client' | 'project'

/**
 * The scope after a pick in one box. A pick brings the boxes above it along
 * (a client's workspace, a project's client and workspace); a pick in an upper
 * box drops what below it no longer fits; "All" clears that box and the ones
 * below it.
 */
export function pickScope(
  current: ReportScope,
  box: ScopeBox,
  id: string,
  projects: ReadonlyMap<string, Project>,
  clients: ReadonlyMap<string, Client>,
): ReportScope {
  const all = id === ALL_ID
  if (box === 'project') {
    if (all) return { ...current, projectId: null }
    return normalizeScope({ ...current, projectId: id }, projects, clients)
  }
  if (box === 'client') {
    if (all) return { ...current, clientId: null, projectId: null }
    return normalizeScope({ ...current, clientId: id, projectId: null }, projects, clients)
  }
  if (all) return ALL_SCOPE
  const client = current.clientId ? clients.get(current.clientId) : undefined
  const project = current.projectId ? projects.get(current.projectId) : undefined
  return {
    workspaceId: id,
    clientId: client?.workspaceId === id ? current.clientId : null,
    projectId: project?.workspaceId === id ? current.projectId : null,
  }
}
