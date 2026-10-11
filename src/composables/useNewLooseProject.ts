import { useProjectsStore } from '@/stores/projects'
import { useViewStore } from '@/stores/view'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useSidebarNavigation } from '@/composables/useSidebarNavigation'
import type { Project } from '@/domain/types'

/**
 * Creating a project without a client — all it takes to start tracking time —
 * and opening its tasks. In the given workspace, else the selected one, else
 * the first (made if there is none yet).
 */
export function useNewLooseProject() {
  const projects = useProjectsStore()
  const view = useViewStore()
  const workspaces = useWorkspacesStore()
  const nav = useSidebarNavigation()

  async function create(
    payload: { name: string; color: string },
    workspaceId?: string | null,
  ): Promise<Project | undefined> {
    const wsId = workspaceId ?? view.selectedWorkspaceId ?? (await workspaces.ensureDefault()).id
    const created = await projects.create({ ...payload, clientId: null, workspaceId: wsId })
    if (created) nav.pickLooseProject(created.id)
    return created
  }

  return { create }
}
