import { computed } from 'vue'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useViewStore } from '@/stores/view'
import { useSidebarTree } from '@/composables/useSidebarTree'
import { useSidebarNavigation } from '@/composables/useSidebarNavigation'
import type { Client, Project } from '@/domain/types'

/** What the switcher's button says: `owner / name`, like a repository. */
export interface ContextLabel {
  /** The client, when a project of it is picked; null otherwise. */
  owner: string | null
  name: string
}

/** One client and its projects; `client` is null for the projects without one. */
export interface ContextGroup {
  client: Client | null
  projects: Project[]
}

/**
 * The phone title bar's client/project switcher: what is picked, in the
 * sidebar's order the clients and projects of its workspace, and picking one
 * (which opens the tasks page, as the sidebar does).
 */
export function useContextSwitcher() {
  const view = useViewStore()
  const clients = useClientsStore()
  const projects = useProjectsStore()
  const tree = useSidebarTree()
  const nav = useSidebarNavigation()

  const currentClient = computed(() =>
    view.selectedClientId ? (clients.lookup.get(view.selectedClientId) ?? null) : null,
  )
  const currentLoose = computed(() =>
    view.selectedLooseProjectId ? (projects.lookup.get(view.selectedLooseProjectId) ?? null) : null,
  )

  const label = computed<ContextLabel | null>(() => {
    const client = currentClient.value
    if (client) {
      const picked = view.selectedProjectId
      const project = picked === 'all' ? null : projects.lookup.get(picked)
      return project
        ? { owner: client.name, name: project.name }
        : { owner: null, name: client.name }
    }
    const loose = currentLoose.value
    return loose ? { owner: null, name: loose.name } : null
  })

  /** The selected workspace, else the one of whatever is picked; null lists every one. */
  const workspaceId = computed(
    () =>
      view.selectedWorkspaceId ??
      currentClient.value?.workspaceId ??
      currentLoose.value?.workspaceId ??
      null,
  )

  const groups = computed<ContextGroup[]>(() => {
    const wsIds = workspaceId.value ? [workspaceId.value] : tree.workspaces.value.map((w) => w.id)
    const projectsOf = (clientId: string) => projects.items.filter((p) => p.clientId === clientId)
    const withClient = wsIds.flatMap((ws) =>
      tree.clientsIn(ws).map((client) => ({ client, projects: projectsOf(client.id) })),
    )
    const loose = wsIds.flatMap((ws) => tree.looseProjectsIn(ws))
    return loose.length > 0 ? [...withClient, { client: null, projects: loose }] : withClient
  })

  function pickClient(id: string): void {
    nav.pickClient(id)
  }
  function pickProject(project: Project): void {
    if (project.clientId === null) return nav.pickLooseProject(project.id)
    nav.pickClient(project.clientId) // resets the project to "all" …
    view.selectProject(project.id) // … so this comes second
  }

  const isCurrentClient = (id: string) =>
    view.selectedClientId === id && view.selectedProjectId === 'all'
  const isCurrentProject = (project: Project) =>
    project.clientId === null
      ? view.selectedLooseProjectId === project.id
      : view.selectedClientId === project.clientId && view.selectedProjectId === project.id

  return { label, groups, pickClient, pickProject, isCurrentClient, isCurrentProject }
}
