import { computed } from 'vue'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useSyncStore } from '@/stores/sync'

/**
 * Whether a list may still be on its way, so a screen shows a loading
 * indicator instead of "there are none": until the store's first load has
 * finished, and while a just-signed-in device downloads the account's data.
 */
export function useDataLoading() {
  const sync = useSyncStore()
  const workspaces = useWorkspacesStore()
  const clients = useClientsStore()
  const projects = useProjectsStore()

  return {
    workspaces: computed(() => !workspaces.loaded || sync.firstSyncWaiting),
    clients: computed(() => !clients.loaded || sync.firstSyncWaiting),
    projects: computed(() => !projects.loaded || sync.firstSyncWaiting),
  }
}
