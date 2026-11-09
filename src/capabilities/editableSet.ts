// The editable set: which of a limited account's workspaces, clients and
// projects it may still change. The oldest N of each, where N is the limit;
// a client only counts inside an editable workspace, a project only inside an
// editable workspace and under an editable client (or none). Everything else
// stays readable but read-only, so a lower limit never hides data.
//
// The server holds the same rule (server/src/capabilities/editable.rs); both
// pass server/tests/fixtures/editable-set.json, so they cannot drift apart.

/** Per-kind limits; `null` means no limit. */
export interface Limits {
  workspaces: number | null
  clients: number | null
  projects: number | null
  tasks: number | null
}

/** One workspace, client or project that is not deleted (archived ones count). */
export interface TreeNode {
  id: string
  created_at: string
  workspace_id?: string | null
  client_id?: string | null
}

export interface Tree {
  workspaces: readonly TreeNode[]
  clients: readonly TreeNode[]
  projects: readonly TreeNode[]
}

export interface EditableSet {
  workspace(id: string): boolean
  client(id: string): boolean
  /** A project that is not a default project; a default project is editable when its client is. */
  project(id: string): boolean
}

const DEFAULT_PROJECT_SUFFIX = ':no-project'

// RFC 3339, as the server parses it: date, `T`/`t`/space, time, optional
// fraction, then `Z` or an offset.
const RFC3339 = /^(\d{4}-\d{2}-\d{2})[Tt ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?([Zz]|[+-]\d{2}:\d{2})$/

/** An instant to sort by: whole milliseconds, then the digits after them. Null when it does not parse. */
interface Instant {
  ms: number
  rest: string
}

export function parseInstant(value: string): Instant | null {
  const m = RFC3339.exec(value)
  if (!m) return null
  const [, date, time, fraction = '', zone] = m
  const ms = Date.parse(
    `${date}T${time}.${fraction.slice(0, 3).padEnd(3, '0')}${zone.toUpperCase()}`,
  )
  if (Number.isNaN(ms)) return null
  return { ms, rest: fraction.slice(3).replace(/0+$/, '') }
}

function compareInstants(a: Instant | null, b: Instant | null): number {
  if (a && b) {
    if (a.ms !== b.ms) return a.ms < b.ms ? -1 : 1
    const width = Math.max(a.rest.length, b.rest.length)
    const x = a.rest.padEnd(width, '0')
    const y = b.rest.padEnd(width, '0')
    return x < y ? -1 : x > y ? 1 : 0
  }
  if (a) return -1
  if (b) return 1
  return 0
}

/** Whether project `id` is its client's default project: `<client id>:no-project`. */
export function isDefaultProject(id: string, clientId: string | null | undefined): boolean {
  return !!clientId && id === `${clientId}${DEFAULT_PROJECT_SUFFIX}`
}

/** The client whose default project `id` is, or null when `id` is not one. */
export function defaultProjectClient(id: string): string | null {
  return id.endsWith(DEFAULT_PROJECT_SUFFIX) && id.length > DEFAULT_PROJECT_SUFFIX.length
    ? id.slice(0, -DEFAULT_PROJECT_SUFFIX.length)
    : null
}

/** The ids of the first `limit` eligible nodes, oldest first; all of them when `limit` is null. */
function oldest(
  nodes: readonly TreeNode[],
  limit: number | null,
  eligible: (node: TreeNode) => boolean,
): Set<string> {
  const sorted = nodes
    .filter(eligible)
    .map((node) => ({ node, at: parseInstant(node.created_at) }))
    .sort((a, b) => {
      const byTime = compareInstants(a.at, b.at)
      if (byTime !== 0) return byTime
      return a.node.id < b.node.id ? -1 : a.node.id > b.node.id ? 1 : 0
    })
  const taken = limit === null ? sorted : sorted.slice(0, limit)
  return new Set(taken.map(({ node }) => node.id))
}

export function editableSet(limits: Limits, tree: Tree): EditableSet {
  const workspaces = oldest(tree.workspaces, limits.workspaces, () => true)
  const inEditableWorkspace = (node: TreeNode) =>
    !!node.workspace_id && workspaces.has(node.workspace_id)
  const clients = oldest(tree.clients, limits.clients, inEditableWorkspace)
  const projects = oldest(
    tree.projects,
    limits.projects,
    (node) =>
      !isDefaultProject(node.id, node.client_id) &&
      inEditableWorkspace(node) &&
      (!node.client_id || clients.has(node.client_id)),
  )
  return {
    workspace: (id) => workspaces.has(id),
    client: (id) => clients.has(id),
    project: (id) => projects.has(id),
  }
}

/** Whether no limit applies at all, the tasks' one included: then nothing needs computing. */
export function isUnlimited(limits: Limits): boolean {
  return (
    limits.workspaces === null &&
    limits.clients === null &&
    limits.projects === null &&
    limits.tasks === null
  )
}
