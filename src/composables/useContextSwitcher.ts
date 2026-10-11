import { computed } from 'vue'
import { useRouter } from 'vue-router'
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

/**
 * The phone title bar's client/project switcher: what is picked, in the
 * sidebar's order what the sidebar lists for its workspace — the clients, then
 * the projects without one — and picking one (which opens the tasks page, as
 * the sidebar does) — and where the name itself leads. A client's own projects are not listed: the project pills
 * under the bar pick those, and a project named like its client would read as
 * the client twice.
 */
export function useContextSwitcher() {
  const view = useViewStore()
  const clients = useClientsStore()
  const projects = useProjectsStore()
  const tree = useSidebarTree()
  const nav = useSidebarNavigation()
  const router = useRouter()

  const currentClient = computed(() =>
    view.selectedClientId ? (clients.lookup.get(view.selectedClientId) ?? null) : null,
  )
  // `items` first: a project created just now is there before `lookup`, which
  // only `loadAll()` fills
  const currentLoose = computed(() => {
    const id = view.selectedLooseProjectId
    if (!id) return null
    return projects.items.find((p) => p.id === id) ?? projects.lookup.get(id) ?? null
  })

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

  const wsIds = computed(() =>
    workspaceId.value ? [workspaceId.value] : tree.workspaces.value.map((w) => w.id),
  )
  const clientList = computed<Client[]>(() => wsIds.value.flatMap((ws) => tree.clientsIn(ws)))
  const looseProjects = computed<Project[]>(() =>
    wsIds.value.flatMap((ws) => tree.looseProjectsIn(ws)),
  )

  function pickClient(id: string): void {
    nav.pickClient(id)
  }
  function pickProject(project: Project): void {
    if (project.clientId === null) return nav.pickLooseProject(project.id)
    nav.pickClient(project.clientId) // resets the project to "all" …
    view.selectProject(project.id) // … so this comes second
  }

  /**
   * Where the name in the bar leads: a client's dashboard, or for a project
   * without a client (which has no dashboard) its tasks. Null before anything
   * is picked.
   */
  const currentTarget = computed<'client' | 'project' | null>(() =>
    currentClient.value ? 'client' : currentLoose.value ? 'project' : null,
  )
  function openCurrent(): void {
    if (currentTarget.value === 'client') void router.push('/client')
    else if (currentTarget.value === 'project') void router.push('/')
  }

  // marked whichever of its projects is picked: the list names none of them
  const isCurrentClient = (id: string) => view.selectedClientId === id
  const isCurrentProject = (project: Project) =>
    project.clientId === null
      ? view.selectedLooseProjectId === project.id
      : view.selectedClientId === project.clientId && view.selectedProjectId === project.id

  return {
    label,
    clients: clientList,
    looseProjects,
    pickClient,
    pickProject,
    currentTarget,
    openCurrent,
    isCurrentClient,
    isCurrentProject,
  }
}
