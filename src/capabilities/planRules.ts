// What a limited account may still create and change, from its limits and its
// workspaces, clients and projects: the app's side of the server's checks
// (docs/capabilities.md, "Limits in practice"). The app blocks first so the
// server's refusal stays rare; the server decides in the end.
import {
  defaultProjectClient,
  editableSet,
  isDefaultProject,
  isUnlimited,
  type Limits,
  type Tree,
} from './editableSet'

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
  /** Tasks only count: they are not part of the editable set. */
  taskCount: number
}

export type LimitedKind = 'workspace' | 'client' | 'project' | 'task'

/** Why a new item is refused: its kind is at its limit, or where it would go is read-only. */
export type CreateRefusal = LimitedKind | 'read-only'

/** Where a new item would go: its workspace and client; a task names its project. */
export interface CreatePlace {
  workspaceId?: string
  clientId?: string | null
  projectId?: string
}

export interface PlanRules {
  /** True when nothing is limited: every check below then says yes. */
  readonly unlimited: boolean
  workspaceEditable(id: string): boolean
  clientEditable(id: string): boolean
  /** A default project is editable when its client is. */
  projectEditable(id: string, clientId: string | null): boolean
  /**
   * The same, by id alone. A client's default project not made yet follows
   * its client; any other project not known here is left to the server.
   */
  projectIdEditable(id: string): boolean
  /** Null when a new `kind` may be made at `place`; otherwise why not. */
  refuseCreate(kind: LimitedKind, place?: CreatePlace): CreateRefusal | null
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

const KINDS: readonly LimitedKind[] = ['workspace', 'client', 'project', 'task']

function limitOf(limits: Limits, kind: LimitedKind): number | null {
  if (kind === 'workspace') return limits.workspaces
  if (kind === 'client') return limits.clients
  if (kind === 'project') return limits.projects
  return limits.tasks
}

/** How many of each kind count against the limits: a default project never does. */
export function countItems(items: PlanItems): Record<LimitedKind, number> {
  return {
    workspace: items.workspaces.length,
    client: items.clients.length,
    project: items.projects.filter((p) => !isDefaultProject(p.id, p.clientId)).length,
    task: items.taskCount,
  }
}

/** The kinds `counts` holds more of than `limits` allow, in a fixed order. */
export function overLimit(limits: Limits, counts: Record<LimitedKind, number>): LimitedKind[] {
  return KINDS.filter((kind) => {
    const limit = limitOf(limits, kind)
    return limit !== null && counts[kind] > limit
  })
}

const EVERYTHING: PlanRules = {
  unlimited: true,
  workspaceEditable: () => true,
  clientEditable: () => true,
  projectEditable: () => true,
  projectIdEditable: () => true,
  refuseCreate: () => null,
}

export function planRules(limits: Limits, items: PlanItems): PlanRules {
  if (isUnlimited(limits)) return EVERYTHING
  const set = editableSet(limits, toTree(items))
  const counts = countItems(items)
  const clientEditable = (id: string) => set.client(id)
  const projectEditable = (id: string, clientId: string | null) =>
    isDefaultProject(id, clientId) ? clientEditable(clientId as string) : set.project(id)
  function projectIdEditable(id: string): boolean {
    const project = items.projects.find((p) => p.id === id)
    if (project) return projectEditable(project.id, project.clientId ?? null)
    const clientId = defaultProjectClient(id)
    return clientId === null || clientEditable(clientId)
  }

  /** Whether the place a new item goes is editable. */
  function placeEditable(kind: LimitedKind, place: CreatePlace): boolean {
    if (kind === 'workspace') return true
    if (kind === 'task') return !place.projectId || projectIdEditable(place.projectId)
    const { workspaceId = '', clientId = null } = place
    if (!set.workspace(workspaceId)) return false
    return kind === 'client' || clientId === null || set.client(clientId)
  }

  return {
    unlimited: false,
    workspaceEditable: (id) => set.workspace(id),
    clientEditable,
    projectEditable,
    projectIdEditable,
    // read-only first: an upgrade window that says "your plan allows 1" is
    // wrong when there is room and the parent is what is read-only
    refuseCreate: (kind, place = {}) => {
      if (!placeEditable(kind, place)) return 'read-only'
      const limit = limitOf(limits, kind)
      return limit === null || counts[kind] < limit ? null : kind
    },
  }
}
