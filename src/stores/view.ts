import { defineStore } from 'pinia'
import { ref } from 'vue'
import { defaultWorkingDays, monthDays } from '@/utils/workGoal'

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
  // a task to briefly highlight/scroll to on the Tasks screen (e.g. after navigating
  // there from the running-task popup)
  const highlightTaskId = ref<string | null>(null)
  // ids of group-head tasks whose children are folded away on the Tasks screen;
  // survives route changes but is deliberately not persisted
  const collapsedGroups = ref(new Set<string>())
  // The days the user counts as working days in the month plan, as local date
  // keys, by month ("YYYY-MM"). Only a month the user has tapped a day of is
  // here; the rest are Monday to Friday. Kept for the session, not persisted.
  const pickedWorkingDays = ref(new Map<string, ReadonlySet<string>>())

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

  /** A month's working days ("YYYY-MM"): the user's picks, or Monday to Friday. */
  function workingDaysOf(month: string): ReadonlySet<string> {
    const picked = pickedWorkingDays.value.get(month)
    if (picked) return picked
    const [year, m] = month.split('-').map(Number)
    return defaultWorkingDays(monthDays(new Date(), new Date(year, m - 1, 1)))
  }

  function toggleWorkingDay(dateKey: string) {
    const month = dateKey.slice(0, 7)
    // replaced rather than mutated so the computed views that read it re-run
    const next = new Set(workingDaysOf(month))
    if (next.has(dateKey)) next.delete(dateKey)
    else next.add(dateKey)
    pickedWorkingDays.value = new Map(pickedWorkingDays.value).set(month, next)
  }

  return {
    selectedWorkspaceId,
    selectedClientId,
    selectedProjectId,
    selectedLooseProjectId,
    highlightTaskId,
    selectWorkspace,
    selectClient,
    selectProject,
    selectLooseProject,
    highlightTask,
    collapsedGroups,
    toggleGroup,
    expandGroup,
    workingDaysOf,
    toggleWorkingDay,
  }
})
