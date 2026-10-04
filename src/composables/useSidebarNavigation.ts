import { useRoute, useRouter } from 'vue-router'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useViewStore } from '@/stores/view'

/**
 * What a click in the sidebar selects. Picking a client or a loose project
 * also highlights its workspace, and opens the tasks page from elsewhere.
 */
export function useSidebarNavigation() {
  const router = useRouter()
  const route = useRoute()
  const view = useViewStore()
  const clients = useClientsStore()
  const projects = useProjectsStore()

  function toTasks(): void {
    if (route.path !== '/') router.push('/')
  }

  function pickWorkspace(id: string): void {
    view.selectWorkspace(id)
  }

  function pickClient(id: string): void {
    view.selectClient(id)
    const c = clients.lookup.get(id)
    if (c) view.selectWorkspace(c.workspaceId)
    toTasks()
  }

  function pickLooseProject(id: string): void {
    view.selectLooseProject(id)
    const p = projects.lookup.get(id)
    if (p) view.selectWorkspace(p.workspaceId)
    toTasks()
  }

  function addClientTo(wsId: string): void {
    view.selectWorkspace(wsId)
    router.push('/clients/new')
  }

  return { pickWorkspace, pickClient, pickLooseProject, addClientTo }
}
