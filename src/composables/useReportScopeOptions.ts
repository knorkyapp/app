import { computed } from 'vue'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import type { ReportScope } from '@/utils/reportScope'

/**
 * What the Reports page's boxes choose among: the active workspaces, clients
 * and projects. An archived one the address names stays among them, so the
 * box still says what is shown.
 */
export function useReportScopeOptions(scope: () => ReportScope) {
  const workspaces = useWorkspacesStore()
  const clients = useClientsStore()
  const projects = useProjectsStore()

  function withChosen<T extends { id: string }>(
    list: T[],
    chosenId: string | null,
    lookup: Map<string, T>,
  ): T[] {
    const chosen = chosenId ? lookup.get(chosenId) : undefined
    return chosen && !list.some((e) => e.id === chosen.id) ? [...list, chosen] : list
  }

  return {
    workspaces: computed(() =>
      withChosen(workspaces.items, scope().workspaceId, workspaces.lookup),
    ),
    clients: computed(() => withChosen(clients.items, scope().clientId, clients.lookup)),
    projects: computed(() => withChosen(projects.items, scope().projectId, projects.lookup)),
  }
}
