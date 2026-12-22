import { computed, watch } from 'vue'
import { useRoute, useRouter, type LocationQuery } from 'vue-router'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useViewStore, type TasksView } from '@/stores/view'
import { useDataLoading } from '@/composables/useDataLoading'

const TASKS_PATH = '/'
// the address's names for the tasks page's view; the rest (a panel) stays
const VIEW_PARAMS = ['client', 'project', 'loose', 'tab']

function one(value: LocationQuery[string]): string | null {
  const v = Array.isArray(value) ? value[0] : value
  return v ? v : null
}

/** The view an address names, or null when it names none. */
function viewFromQuery(query: LocationQuery): TasksView | null {
  const clientId = one(query.client)
  const looseProjectId = clientId ? null : one(query.loose)
  if (!clientId && !looseProjectId) return null
  return {
    clientId,
    looseProjectId,
    projectId: (clientId && one(query.project)) || 'all',
    tab: one(query.tab) === 'notes' ? 'notes' : 'tasks',
  }
}

function viewToQuery(view: TasksView): Record<string, string> {
  const query: Record<string, string> = {}
  if (view.clientId) {
    query.client = view.clientId
    if (view.projectId !== 'all') query.project = view.projectId
  } else if (view.looseProjectId) {
    query.loose = view.looseProjectId
  }
  if (view.tab === 'notes') query.tab = 'notes'
  return query
}

const sameView = (a: Record<string, string>, b: Record<string, string>) =>
  VIEW_PARAMS.every((key) => a[key] === b[key])

function viewPart(query: LocationQuery): Record<string, string> {
  const part: Record<string, string> = {}
  for (const key of VIEW_PARAMS) {
    const v = one(query[key])
    if (v) part[key] = v
  }
  return part
}

/**
 * The tasks page's client, project and tab, kept in its address
 * (`/?client=&project=&tab=notes`, `/?loose=` for a project without a client),
 * so Back and Forward step through them and a reload or a bookmark keeps them.
 *
 * The view store stays where the app changes them. A change made on the
 * tasks page adds a history step; an address on it that names nothing yet
 * (the first load, a link to "/") is filled in without one. Installed once,
 * in App.vue.
 */
export function useTasksViewInAddress(): void {
  const route = useRoute()
  const router = useRouter()
  const view = useViewStore()
  const clients = useClientsStore()
  const projects = useProjectsStore()
  const loading = useDataLoading()

  // An address naming a client or project that is gone (archived, deleted):
  // the app moves on by itself, and that move takes the entry's place, or
  // Back would land on the gone one and be sent on again
  function namesGone(named: TasksView): boolean {
    if (loading.clients.value || loading.projects.value) return false
    if (named.clientId) return !clients.items.some((c) => c.id === named.clientId)
    if (named.looseProjectId) return !projects.items.some((p) => p.id === named.looseProjectId)
    return false
  }

  const stored = computed<TasksView>(() => ({
    clientId: view.selectedClientId,
    looseProjectId: view.selectedLooseProjectId,
    projectId: view.selectedProjectId,
    tab: view.pageTab,
  }))

  function writeAddress(how: 'push' | 'replace'): void {
    const want = viewToQuery(stored.value)
    if (sameView(viewPart(route.query), want)) return
    const rest = Object.fromEntries(
      Object.entries(route.query).filter(([key]) => !VIEW_PARAMS.includes(key)),
    )
    void router[how]({ path: route.path, query: { ...rest, ...want }, hash: route.hash })
  }

  // the address → the page (opening it, Back, Forward)
  watch(
    () => (route.path === TASKS_PATH ? route.fullPath : null),
    (onTasks) => {
      if (onTasks === null) return
      const named = viewFromQuery(route.query)
      if (!named) return writeAddress('replace')
      if (sameView(viewToQuery(named), viewToQuery(stored.value))) return
      view.showView(named)
      const workspaceId = named.clientId
        ? clients.lookup.get(named.clientId)?.workspaceId
        : named.looseProjectId
          ? projects.lookup.get(named.looseProjectId)?.workspaceId
          : undefined
      if (workspaceId) view.selectWorkspace(workspaceId)
    },
    { immediate: true },
  )

  // the page → the address: a step of its own, unless the address named
  // nothing yet (the restore's first pick at launch) or something gone
  watch(stored, () => {
    if (route.path !== TASKS_PATH) return
    const named = viewFromQuery(route.query)
    writeAddress(named && !namesGone(named) ? 'push' : 'replace')
  })
}
