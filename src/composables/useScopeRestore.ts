import { watch } from 'vue'
import { settingKey } from '@/config/app'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useViewStore } from '@/stores/view'
import { useDataLoading } from '@/composables/useDataLoading'
import { getRepository } from '@/storage'
import { createLogger } from '@/utils/log'

const log = createLogger('scope')

/** What the tasks page was last scoped to on this device. */
export type LastScope =
  { kind: 'client'; id: string; projectId: 'all' | string } | { kind: 'project'; id: string }

export const LAST_SCOPE_KEY = settingKey('lastScope')

// A per-device convenience: browser storage can be missing or refuse (private
// windows, blocked site data), and then the app simply opens on the first one.
function readLast(): LastScope | null {
  try {
    return JSON.parse(localStorage.getItem(LAST_SCOPE_KEY) ?? 'null') as LastScope | null
  } catch {
    return null
  }
}
function writeLast(scope: LastScope): void {
  try {
    localStorage.setItem(LAST_SCOPE_KEY, JSON.stringify(scope))
  } catch {
    // not remembered; the next launch opens on the first one instead
  }
}

/** Whether `id` is in neither the active list nor the archived ones. */
function gone(id: string, items: { id: string }[], lookup: Map<string, unknown>): boolean {
  return !lookup.has(id) && !items.some((item) => item.id === id)
}

/** Selects the active project time was tracked on last, with its client. */
function selectTracked(projectId: string | null | undefined): boolean {
  const view = useViewStore()
  const project = useProjectsStore().items.find((p) => p.id === projectId)
  if (!project) return false
  if (project.clientId === null) {
    view.selectLooseProject(project.id)
  } else {
    if (!useClientsStore().items.some((c) => c.id === project.clientId)) return false
    view.selectClient(project.clientId)
    view.selectProject(project.id)
  }
  view.selectWorkspace(project.workspaceId)
  return true
}

/**
 * With no client and no project selected, and the data in: selects the
 * project time was tracked on last, on any device, with its client. Else the
 * client or project used last on this device, which may be one only looked
 * at or just made. When that is gone too: the first client, else the first
 * project without one. Does nothing while a list may still be on its way: a
 * first download fills it bit by bit, and the last-used client may not be
 * among the first to arrive.
 *
 * A selection of something that is gone counts as none: deleted on another
 * device, or with all of the account's data, it would leave the app on
 * nothing, with no name to show in the title bar.
 *
 * Done when the promise resolves: where time was tracked last is read from
 * storage first, the first time.
 */
export async function restoreScope(): Promise<void> {
  const view = useViewStore()
  const clients = useClientsStore()
  const projects = useProjectsStore()
  const loading = useDataLoading()
  if (loading.clients.value || loading.projects.value) return
  if (view.lastTrackedProjectId === undefined) {
    // read only now: after a sign-in, the time entries come with the download
    await readLastTracked()
    return restoreScope()
  }
  const clientId = view.selectedClientId
  const looseId = view.selectedLooseProjectId
  if (clientId && !gone(clientId, clients.items, clients.lookup)) return
  if (looseId && !gone(looseId, projects.items, projects.lookup)) return
  if (clientId || looseId) view.selectClient(null) // clears a gone project as well

  if (selectTracked(view.lastTrackedProjectId)) return
  const last = readLast()
  if (last?.kind === 'client') {
    const client = clients.items.find((c) => c.id === last.id)
    if (client) {
      view.selectClient(client.id)
      view.selectWorkspace(client.workspaceId)
      const project = projects.items.find((p) => p.id === last.projectId)
      if (project?.clientId === client.id) view.selectProject(project.id)
      return
    }
  }
  const loose = (id?: string) =>
    projects.items.find((p) => p.clientId === null && (id === undefined || p.id === id))
  const lastLoose = last?.kind === 'project' ? loose(last.id) : undefined
  if (lastLoose) {
    view.selectLooseProject(lastLoose.id)
    view.selectWorkspace(lastLoose.workspaceId)
    return
  }
  const firstClient = clients.items[0]
  if (firstClient) {
    view.selectClient(firstClient.id)
    view.selectWorkspace(firstClient.workspaceId)
    return
  }
  const firstLoose = loose()
  if (firstLoose) {
    view.selectLooseProject(firstLoose.id)
    view.selectWorkspace(firstLoose.workspaceId)
  }
}

// one read per app (per view store), however often a restore asks meanwhile
const reads = new WeakMap<object, Promise<void>>()

/** Reads where time was tracked last; unreadable counts as nowhere. */
function readLastTracked(): Promise<void> {
  const view = useViewStore()
  let read = reads.get(view)
  if (!read) {
    read = (async () => {
      try {
        view.lastTrackedProjectId = await (await getRepository()).lastTrackedProjectId()
      } catch (e) {
        log.error('could not read where time was tracked last', e)
        view.lastTrackedProjectId = null
      }
    })()
    reads.set(view, read)
  }
  return read
}

/**
 * Keeps the tasks page from ever opening on nothing: remembers every pick, and
 * restores one (`restoreScope`) whenever nothing is selected and the data is
 * in. "Whenever" matters after a sign-in: the account downloads after the app
 * has opened, and a pick made at launch found nothing to pick.
 *
 * Installed once, in App.vue.
 */
export function useScopeRestore(): void {
  const view = useViewStore()
  const clients = useClientsStore()
  const projects = useProjectsStore()
  const loading = useDataLoading()

  watch(
    () => [view.selectedClientId, view.selectedProjectId, view.selectedLooseProjectId] as const,
    ([clientId, projectId, looseId]) => {
      if (clientId) writeLast({ kind: 'client', id: clientId, projectId })
      else if (looseId) writeLast({ kind: 'project', id: looseId })
    },
  )

  watch(
    () => [
      view.lastTrackedProjectId,
      view.selectedClientId,
      view.selectedLooseProjectId,
      loading.clients.value,
      loading.projects.value,
      clients.items,
      clients.lookup,
      projects.items,
      projects.lookup,
    ],
    restoreScope,
    { immediate: true },
  )
}
