import { useRouter } from 'vue-router'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useViewStore } from '@/stores/view'
import { clientOfDefaultProject, isDefaultProjectId } from '@/domain/defaultProject'

/**
 * Opens a task where it lives: its client and project selected on the Tasks
 * screen (or its project, when that has no client), and the card flagged to
 * flash. Used by every running-task control: the title bar's player, the
 * phone's running sheet and today's total.
 */
export function useGoToTask() {
  const router = useRouter()
  const tasks = useTasksStore()
  const projects = useProjectsStore()
  const view = useViewStore()

  return function goToTask(taskId: string): void {
    const t = tasks.lookup.get(taskId)
    if (!t) return
    const p = projects.lookup.get(t.projectId) ?? projects.items.find((x) => x.id === t.projectId)
    // a client's "no project" may not be loaded as a project, but its id names the client
    const clientId =
      p?.clientId ?? (isDefaultProjectId(t.projectId) ? clientOfDefaultProject(t.projectId) : null)
    if (clientId) {
      view.selectClient(clientId) // resets the project tab to "all" …
      view.selectProject(t.projectId) // … so this comes second
    } else if (p) {
      // a project without a client is a scope of its own: with a client still
      // selected, its tab would filter that client's list down to nothing
      view.selectLooseProject(p.id)
    }
    if (p) view.selectWorkspace(p.workspaceId)
    view.highlightTask(taskId)
    void router.push('/')
  }
}
