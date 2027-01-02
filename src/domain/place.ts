import type { Client, Project, Workspace } from './types'
import { clientOfDefaultProject, defaultProjectId, isDefaultProjectId } from './defaultProject'

/**
 * Where something belongs, as the place picker (PlacePicker.vue) says it: a
 * workspace; in it a client, or a project without one; and of a client one of
 * its projects. A client with no project is the client itself.
 */
export interface Place {
  workspaceId: string
  clientId: string | null
  projectId: string | null
}

/** What can be chosen. */
export interface Places {
  workspaces: Workspace[]
  clients: Client[]
  projects: Project[]
}

/** A client's projects (not its no-project one), or a workspace's projects without a client. */
export function projectsAt(place: Place, projects: Project[]): Project[] {
  return projects.filter(
    (p) =>
      p.clientId === place.clientId &&
      (place.clientId !== null || p.workspaceId === place.workspaceId) &&
      !isDefaultProjectId(p.id),
  )
}

/** The place of a project id, made yet or not; null for one that is not known. */
export function placeOfProject(id: string, places: Omit<Places, 'workspaces'>): Place | null {
  if (isDefaultProjectId(id)) {
    const client = places.clients.find((c) => c.id === clientOfDefaultProject(id))
    return client ? { workspaceId: client.workspaceId, clientId: client.id, projectId: null } : null
  }
  const project = places.projects.find((p) => p.id === id)
  if (!project) return null
  return { workspaceId: project.workspaceId, clientId: project.clientId, projectId: id }
}

/** The client, on its first project if it has one. */
export function firstOfClient(client: Client, projects: Project[]): Place {
  const place = { workspaceId: client.workspaceId, clientId: client.id, projectId: null }
  return { ...place, projectId: projectsAt(place, projects)[0]?.id ?? null }
}

/** The workspace's first client, else its first project without one, else the workspace. */
export function firstOfWorkspace(workspaceId: string, places: Omit<Places, 'workspaces'>): Place {
  const client = places.clients.find((c) => c.workspaceId === workspaceId)
  if (client) return firstOfClient(client, places.projects)
  const bare = { workspaceId, clientId: null, projectId: null }
  return { ...bare, projectId: projectsAt(bare, places.projects)[0]?.id ?? null }
}

export interface PlacePreset {
  presetWorkspaceId?: string
  presetClientId?: string
  presetProjectId?: string
}

/** Where a dialog starts: the project it was opened for, else the client, else the workspace. */
export function startPlace(preset: PlacePreset, places: Places): Place {
  const project = preset.presetProjectId ? placeOfProject(preset.presetProjectId, places) : null
  if (project) return project
  const client = places.clients.find((c) => c.id === preset.presetClientId)
  if (client) return firstOfClient(client, places.projects)
  return firstOfWorkspace(preset.presetWorkspaceId ?? places.workspaces[0]?.id ?? '', places)
}

/**
 * The project a task made here goes to: for a client alone its no-project
 * project, by the id it has or will have (useEnsureProject). Empty when the
 * place has none, and a task cannot go there.
 */
export function taskProjectOf(place: Place): string {
  return place.projectId ?? (place.clientId ? defaultProjectId(place.clientId) : '')
}

/** The place as a note stores it: a client or a project, never both. */
export function notePlaceOf(place: Place): Place {
  return place.projectId ? { ...place, clientId: null } : place
}
