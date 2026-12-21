import { defineStore } from 'pinia'
import { ref } from 'vue'

/** What the tasks page shows: a client (and maybe one of its projects) or a loose project, and which side. */
export interface TasksView {
  clientId: string | null
  looseProjectId: string | null
  projectId: 'all' | string
  tab: 'tasks' | 'notes'
}

/** UI view state shared between the sidebar (client selection) and the Tasks screen. */
export const useViewStore = defineStore('view', () => {
  // a workspace id, or null when none is selected yet
  const selectedWorkspaceId = ref<string | null>(null)
  // a client id, or null when none is selected yet
  const selectedClientId = ref<string | null>(null)
  // 'all' = every project of the selected client, otherwise a project id
  const selectedProjectId = ref<'all' | string>('all')
  // a loose project id (a project with clientId === null), or null when none is selected
  const selectedLooseProjectId = ref<string | null>(null)
  // the project time was tracked on last, on any device: null when none,
  // undefined until read (the app opens there, see useScopeRestore)
  const lastTrackedProjectId = ref<string | null | undefined>(undefined)
  // a task to briefly highlight/scroll to on the Tasks screen (e.g. after navigating
  // there from the running-task popup)
  const highlightTaskId = ref<string | null>(null)
  // ids of group-head tasks whose children are folded away on the Tasks screen;
  // survives route changes but is deliberately not persisted
  const collapsedGroups = ref(new Set<string>())
  // what the Tasks screen shows of its client or project: the tasks or the
  // notes. It stays as the sidebar moves to another client or project, so the
  // sidebar walks through the notes as it does through the tasks.
  const pageTab = ref<'tasks' | 'notes'>('tasks')

  function selectWorkspace(id: string | null) {
    selectedWorkspaceId.value = id
  }

  function selectClient(id: string | null) {
    selectedClientId.value = id
    selectedProjectId.value = 'all' // switching client resets the project tab
    selectedLooseProjectId.value = null // selecting a client clears any loose-project selection
  }

  function selectProject(id: 'all' | string) {
    selectedProjectId.value = id
    pageTab.value = 'tasks' // a project pill shows its tasks
  }

  // a project pill on the tasks page: a filter on whichever side is open,
  // tasks or notes; picked again, it lets go and every project shows
  function toggleProject(id: string) {
    selectedProjectId.value = selectedProjectId.value === id ? 'all' : id
  }

  function showTab(tab: 'tasks' | 'notes') {
    pageTab.value = tab
  }

  function selectLooseProject(id: string | null) {
    selectedLooseProjectId.value = id
    selectedClientId.value = null // a loose project is not under a client
    selectedProjectId.value = 'all'
  }

  /** Shows exactly this view of the tasks page (from its address, see useTasksViewInAddress). */
  function showView(next: TasksView) {
    selectedClientId.value = next.clientId
    selectedLooseProjectId.value = next.looseProjectId
    selectedProjectId.value = next.projectId
    pageTab.value = next.tab
  }

  function highlightTask(id: string | null) {
    highlightTaskId.value = id
    if (id) pageTab.value = 'tasks' // the task must be on the page to be shown
  }

  function toggleGroup(id: string) {
    if (collapsedGroups.value.has(id)) collapsedGroups.value.delete(id)
    else collapsedGroups.value.add(id)
  }

  function expandGroup(id: string) {
    collapsedGroups.value.delete(id)
  }

  return {
    selectedWorkspaceId,
    selectedClientId,
    selectedProjectId,
    selectedLooseProjectId,
    lastTrackedProjectId,
    highlightTaskId,
    pageTab,
    showTab,
    selectWorkspace,
    selectClient,
    selectProject,
    toggleProject,
    selectLooseProject,
    showView,
    highlightTask,
    collapsedGroups,
    toggleGroup,
    expandGroup,
  }
})
