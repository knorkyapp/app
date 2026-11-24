import { computed, onMounted } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Task } from '@/domain/types'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useViewStore } from '@/stores/view'
import { useToastsStore } from '@/stores/toasts'
import { useSettingsStore } from '@/stores/settings'
import { useToday } from '@/composables/useToday'
import { isPlanLimitError } from '@/capabilities/planLimitError'
import { dueDayText } from '@/utils/dueDate'
import { dueGroups, importantTasks, myDayTasks, suggestions } from '@/utils/myDay'

// What the My Day page shows: the tasks of the workspace the sidebar has
// selected (every workspace when none is), split into today's picks, the
// suggestions, the starred ones and the dated ones.
export function useMyDayPage() {
  const { t } = useI18n()
  const tasks = useTasksStore()
  const projects = useProjectsStore()
  const workspaces = useWorkspacesStore()
  const view = useViewStore()
  const toasts = useToastsStore()
  const settings = useSettingsStore()
  const today = useToday()

  onMounted(() => Promise.all([projects.load(), workspaces.load(), tasks.loadAll()]))

  const workspace = computed(
    () => workspaces.items.find((w) => w.id === view.selectedWorkspaceId) ?? null,
  )
  const inScope = computed(
    () =>
      new Map(
        projects.items
          .filter((p) => !p.archived && (!workspace.value || p.workspaceId === workspace.value.id))
          .map((p) => [p.id, p.name]),
      ),
  )
  const scoped = computed(() =>
    [...tasks.lookup.values()].filter(
      (t) => t.deletedAt === null && inScope.value.has(t.projectId),
    ),
  )

  const picks = computed(() => myDayTasks(scoped.value, today.value))
  const offered = computed(() => suggestions(scoped.value, today.value))
  const important = computed(() => importantTasks(scoped.value))
  const due = computed(() => dueGroups(scoped.value, today.value))

  const projectName = (task: Task) => inScope.value.get(task.projectId) ?? ''
  const dayText = (day: string | null) =>
    day ? dueDayText(day, settings.locale, today.value) : undefined

  async function setDone(task: Task, done: boolean) {
    try {
      await tasks.toggleDone(task.id, done)
      await tasks.loadAll()
    } catch (e) {
      if (isPlanLimitError(e)) return
      toasts.show({ message: t('myDay.saveFailed', { message: (e as Error).message }) })
    }
  }

  return { today, workspace, picks, offered, important, due, projectName, dayText, setDone }
}
