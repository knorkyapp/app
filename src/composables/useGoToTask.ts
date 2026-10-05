import { useRouter } from 'vue-router'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useViewStore } from '@/stores/view'

/**
 * Opens a task where it lives: its client and project selected on the Tasks
 * screen, and the card flagged to flash. The same jump NowPlaying makes from
 * its list (it keeps its own copy until it is split, see `.eslintrc.cjs`).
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
    if (p?.clientId) view.selectClient(p.clientId)
    view.selectProject(t.projectId)
    view.highlightTask(taskId)
    void router.push('/')
  }
}
