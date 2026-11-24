import { computed } from 'vue'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useSyncStore, type SyncStateName } from '@/stores/sync'

/**
 * The sync states in which a first download can still finish on its own. In
 * any other — offline, sign-in refused, stuck, paused, switched, off — waiting
 * would spin forever; the status bar says what is wrong instead.
 */
const CAN_FINISH: ReadonlySet<SyncStateName> = new Set(['connecting', 'online'])

/**
 * Whether a list may still be on its way, so a screen shows a loading
 * indicator instead of "there are none": until the store's first load has
 * finished, while a just-signed-in device downloads the account's data, and
 * while the web app waits for its first sync of this launch.
 */
export function useDataLoading() {
  const sync = useSyncStore()
  const workspaces = useWorkspacesStore()
  const clients = useClientsStore()
  const projects = useProjectsStore()

  // no status yet is the moment at launch before sync reports: still waiting
  const downloading = computed(
    () =>
      sync.catchingUp ||
      (sync.firstSyncWaiting && (sync.status === null || CAN_FINISH.has(sync.status.state))),
  )

  return {
    workspaces: computed(() => !workspaces.loaded || downloading.value),
    clients: computed(() => !clients.loaded || downloading.value),
    projects: computed(() => !projects.loaded || downloading.value),
  }
}
