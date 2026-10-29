import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { PillOption } from '@/components/SelectPill.vue'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import { ALL_ID, type ReportScope } from '@/utils/reportScope'

type Named = { id: string; name: string; color: string }

/**
 * What the Reports page's three boxes offer: "All", then the active
 * workspaces, the chosen workspace's clients, and the chosen client's projects
 * (or, with no client chosen, the projects without one). An archived entry the
 * address names stays in its list, so the box still says what is shown.
 */
export function useReportScopeOptions(scope: () => ReportScope) {
  const { t } = useI18n()
  const workspaces = useWorkspacesStore()
  const clients = useClientsStore()
  const projects = useProjectsStore()

  const toOption = (e: Named): PillOption => ({ id: e.id, label: e.name, color: e.color })
  function withChosen<T extends Named>(list: T[], chosenId: string | null, lookup: Map<string, T>) {
    const chosen = chosenId ? lookup.get(chosenId) : undefined
    return chosen && !list.some((e) => e.id === chosen.id) ? [...list, chosen] : list
  }

  const workspaceOptions = computed<PillOption[]>(() => [
    { id: ALL_ID, label: t('reports.allWorkspaces') },
    ...withChosen(workspaces.items, scope().workspaceId, workspaces.lookup).map(toOption),
  ])

  const clientOptions = computed<PillOption[]>(() => {
    const ws = scope().workspaceId
    const list = clients.items.filter((c) => !ws || c.workspaceId === ws)
    return [
      { id: ALL_ID, label: t('reports.allClients') },
      ...withChosen(list, scope().clientId, clients.lookup).map(toOption),
    ]
  })

  const projectOptions = computed<PillOption[]>(() => {
    const { workspaceId: ws, clientId } = scope()
    const list = projects.items.filter((p) =>
      clientId ? p.clientId === clientId : p.clientId === null && (!ws || p.workspaceId === ws),
    )
    return [
      { id: ALL_ID, label: t('reports.allProjects') },
      ...withChosen(list, scope().projectId, projects.lookup).map(toOption),
    ]
  })

  // one workspace has nothing to choose between
  const showWorkspace = computed(() => workspaces.items.length > 1)

  return { workspaceOptions, clientOptions, projectOptions, showWorkspace }
}
