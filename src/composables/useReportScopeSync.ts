import { watch } from 'vue'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useViewStore } from '@/stores/view'
import type { ReportScope } from '@/utils/reportScope'

/**
 * The app follows the Reports page: a client or project the page's address
 * names becomes the app's current one too (sidebar, task list), whether it
 * came from a box, Back, a reload or a bookmark. A workspace alone and "All"
 * leave the app where it was, so the task list never lands on a client of
 * another workspace or on nothing. Nothing here navigates: the sidebar's own
 * pick functions jump to the task list.
 */
export function useReportScopeSync(scope: () => ReportScope): void {
  const view = useViewStore()
  const clients = useClientsStore()
  const projects = useProjectsStore()

  function follow() {
    const { clientId, projectId } = scope()
    const project = projectId ? projects.lookup.get(projectId) : undefined
    if (project) {
      view.selectWorkspace(project.workspaceId)
      if (project.clientId === null) {
        if (view.selectedLooseProjectId !== project.id) view.selectLooseProject(project.id)
        return
      }
      if (view.selectedClientId !== project.clientId) view.selectClient(project.clientId)
      view.selectProject(project.id)
      return
    }
    // a project the address names but that is not loaded (yet): wait for it
    if (projectId) return
    const client = clientId ? clients.lookup.get(clientId) : undefined
    if (!client) return
    view.selectWorkspace(client.workspaceId)
    if (view.selectedClientId !== client.id) view.selectClient(client.id)
    view.selectProject('all')
  }

  // Only when what the address names changes, or first becomes known (a cold
  // load names a client before the stores do): a later reload of the data
  // must not undo a pick the user made elsewhere in the meantime.
  const followKey = () => {
    const { clientId, projectId } = scope()
    const known = projectId
      ? projects.lookup.has(projectId)
      : !!clientId && clients.lookup.has(clientId)
    return `${clientId}|${projectId}|${known}`
  }
  watch(followKey, follow, { immediate: true })
}
