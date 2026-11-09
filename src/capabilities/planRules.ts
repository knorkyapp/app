// What a limited account may still create and change, from its limits and its
// workspaces, clients and projects: the app's side of the server's checks
// (docs/capabilities.md, "Limits in practice"). The app blocks first so the
// server's refusal stays rare; the server decides in the end.
import { editableSet, isDefaultProject, isUnlimited, type Limits, type Tree } from './editableSet'

/** A workspace, client or project as the rules need it (the domain types fit). */
export interface PlanNode {
  id: string
  createdAt: string
  workspaceId?: string | null
  clientId?: string | null
}

export interface PlanItems {
  workspaces: readonly PlanNode[]
  clients: readonly PlanNode[]
  projects: readonly PlanNode[]
}

export type LimitedKind = 'workspace' | 'client' | 'project'

export interface PlanRules {
  /** True when nothing is limited: every check below then says yes. */
  readonly unlimited: boolean
  workspaceEditable(id: string): boolean
  clientEditable(id: string): boolean
  /** A default project is editable when its client is. */
  projectEditable(id: string, clientId: string | null): boolean
  canCreateWorkspace(): boolean
  canCreateClient(workspaceId: string): boolean
  canCreateProject(workspaceId: string, clientId: string | null): boolean
}

function toTree(items: PlanItems): Tree {
  const node = (n: PlanNode) => ({
    id: n.id,
    created_at: n.createdAt,
    workspace_id: n.workspaceId ?? null,
    client_id: n.clientId ?? null,
  })
  return {
    workspaces: items.workspaces.map(node),
    clients: items.clients.map(node),
    projects: items.projects.map(node),
  }
}

/** How many of each kind count against the limits: a default project never does. */
export function countItems(items: PlanItems): Record<LimitedKind, number> {
  return {
    workspace: items.workspaces.length,
    client: items.clients.length,
    project: items.projects.filter((p) => !isDefaultProject(p.id, p.clientId)).length,
  }
}

/** The kinds `counts` holds more of than `limits` allow, in a fixed order. */
export function overLimit(limits: Limits, counts: Record<LimitedKind, number>): LimitedKind[] {
  const limitOf: Record<LimitedKind, number | null> = {
    workspace: limits.workspaces,
    client: limits.clients,
    project: limits.projects,
  }
  return (['workspace', 'client', 'project'] as const).filter((kind) => {
    const limit = limitOf[kind]
    return limit !== null && counts[kind] > limit
  })
}

const EVERYTHING: PlanRules = {
  unlimited: true,
  workspaceEditable: () => true,
  clientEditable: () => true,
  projectEditable: () => true,
  canCreateWorkspace: () => true,
  canCreateClient: () => true,
  canCreateProject: () => true,
}

export function planRules(limits: Limits, items: PlanItems): PlanRules {
  if (isUnlimited(limits)) return EVERYTHING
  const set = editableSet(limits, toTree(items))
  const counts = countItems(items)
  const room = (limit: number | null, count: number) => limit === null || count < limit
  const clientEditable = (id: string) => set.client(id)
  return {
    unlimited: false,
    workspaceEditable: (id) => set.workspace(id),
    clientEditable,
    projectEditable: (id, clientId) =>
      isDefaultProject(id, clientId) ? clientEditable(clientId as string) : set.project(id),
    canCreateWorkspace: () => room(limits.workspaces, counts.workspace),
    canCreateClient: (workspaceId) =>
      room(limits.clients, counts.client) && set.workspace(workspaceId),
    canCreateProject: (workspaceId, clientId) =>
      room(limits.projects, counts.project) &&
      set.workspace(workspaceId) &&
      (clientId === null || set.client(clientId)),
  }
}
