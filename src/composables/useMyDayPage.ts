import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { Task } from '@/domain/types'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useViewStore } from '@/stores/view'
import { useSettingsStore } from '@/stores/settings'
import { useTimerStore } from '@/stores/timer'
import { useEntriesStore } from '@/stores/entries'
import { useTagsStore } from '@/stores/tags'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useToday } from '@/composables/useToday'
import { useTaskDrag } from '@/composables/useTaskDrag'
import { todayRange, useTaskTimerActions } from '@/composables/useTaskTimerActions'
import { provideTaskList } from '@/components/tasks/taskListContext'
import { dueDayText } from '@/utils/dueDate'
import { dueGroups, importantTasks, myDayTasks, suggestions, type Suggestion } from '@/utils/myDay'

// What the My Day page shows: the tasks of the workspace the sidebar has
// selected (every workspace when none is), split into today's picks, the
// suggestions, the starred ones and the dated ones. The cards are the tasks
// page's own (TaskListCard), so playing, ticking off and its Undo work the same.
export function useMyDayPage() {
  const { t } = useI18n()
  const tasks = useTasksStore()
  const projects = useProjectsStore()
  const workspaces = useWorkspacesStore()
  const view = useViewStore()
  const settings = useSettingsStore()
  const today = useToday()

  const openId = ref<string | null>(null)
  const editTimeId = ref<string | null>(null)
  const actions = useTaskTimerActions()
  provideTaskList({
    ...actions,
    ...useTaskDrag(),
    canDrag: computed(() => false), // the order here is the page's, not the task's own
    rename: (task: Task, title: string) => void tasks.update({ ...task, title }, task),
    info: (task: Task) => (openId.value = task.id),
    editTime: (task: Task) => (editTimeId.value = task.id),
    ungroup: (task: Task) => void tasks.ungroup(task.id),
  })

  onMounted(() =>
    Promise.all([
      projects.load(),
      workspaces.load(),
      tasks.loadAll(),
      tasks.loadTotals(),
      useTagsStore().loadAll(),
      useTaskLinksStore().loadAll(),
      useTimerStore().init(),
      useEntriesStore().load(todayRange()),
    ]),
  )

  const workspace = computed(
    () => workspaces.items.find((w) => w.id === view.selectedWorkspaceId) ?? null,
  )
  const inScope = computed(
    () =>
      new Map(
        projects.items
          .filter((p) => !p.archived && (!workspace.value || p.workspaceId === workspace.value.id))
          .map((p) => [p.id, p]),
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

  const color = (task: Task) => inScope.value.get(task.projectId)?.color ?? 'var(--primary)'
  const projectName = (task: Task) => inScope.value.get(task.projectId)?.name ?? ''
  /**
   * Why a suggestion is offered, then its project: "Left from Monday · Errands".
   * The reason comes first, so a narrow card cuts the project, not the reason.
   * An overdue or due task says so in its due badge already: only the project.
   */
  function suggestionContext(s: Suggestion): string {
    if (s.reason !== 'earlier' || !s.task.myDay) return projectName(s.task)
    const day = dueDayText(s.task.myDay, settings.locale, today.value)
    return `${t('myDay.reason.earlier', { day })} · ${projectName(s.task)}`
  }

  const openTask = computed(() => (openId.value ? (tasks.lookup.get(openId.value) ?? null) : null))
  const editTimeTask = computed(() =>
    editTimeId.value ? (tasks.lookup.get(editTimeId.value) ?? null) : null,
  )

  return {
    today,
    workspace,
    picks,
    offered,
    important,
    due,
    color,
    projectName,
    suggestionContext,
    actions,
    openId,
    openTask,
    editTimeId,
    editTimeTask,
  }
}
