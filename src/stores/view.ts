import { defineStore } from 'pinia'
import { ref } from 'vue'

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
  }

  function selectLooseProject(id: string | null) {
    selectedLooseProjectId.value = id
    selectedClientId.value = null // a loose project is not under a client
    selectedProjectId.value = 'all'
  }

  function highlightTask(id: string | null) {
    highlightTaskId.value = id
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
    selectWorkspace,
    selectClient,
    selectProject,
    selectLooseProject,
    highlightTask,
    collapsedGroups,
    toggleGroup,
    expandGroup,
  }
})
