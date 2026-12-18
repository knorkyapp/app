import { defineStore } from 'pinia'
import { usePlanStore } from '@/stores/plan'
import { onlyTidies } from '@/capabilities/tidyOnly'
import { ref } from 'vue'
import { getRepository } from '@/storage'
import { useTimerStore } from '@/stores/timer'
import { useNotesStore } from '@/stores/notes'
import type { Client, ClientUpdate, NewClient } from '@/domain/types'

export const useClientsStore = defineStore('clients', () => {
  const items = ref<Client[]>([]) // active only
  const allItems = ref<Client[]>([]) // active + archived, active first
  const lookup = ref<Map<string, Client>>(new Map())
  /** Set once `lookup` has been read: before that, a client missing from it says nothing. */
  const allLoaded = ref(false)
  const loading = ref(false)
  /** Set once the first load has finished: before that, an empty list means
   *  "not read yet", not "there are none". */
  const loaded = ref(false)
  const error = ref<string | null>(null)

  async function load() {
    loading.value = true
    error.value = null
    try {
      const repo = await getRepository()
      items.value = await repo.listClients()
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      loading.value = false
      loaded.value = true
    }
  }

  async function loadAll() {
    try {
      const repo = await getRepository()
      const all = await repo.listAllClients()
      lookup.value = new Map(all.map((c) => [c.id, c]))
      // active first, archived last (stable within each group)
      allItems.value = all.slice().sort((a, b) => Number(a.archived) - Number(b.archived))
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      allLoaded.value = true
    }
  }

  async function create(input: NewClient) {
    usePlanStore().guardCreate('client', { workspaceId: input.workspaceId })
    error.value = null
    try {
      const repo = await getRepository()
      const created = await repo.createClient(input)
      await Promise.all([load(), loadAll()])
      return created
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  // `baseline` is what the caller loaded before editing - never `client`, or
  // nothing is written (same contract as `useTasksStore`'s `update`).
  async function update(client: ClientUpdate, baseline: Client) {
    if (!onlyTidies(client, baseline)) usePlanStore().guardClient(client.id)
    error.value = null
    try {
      const repo = await getRepository()
      await repo.updateClient(client, baseline)
      await Promise.all([load(), loadAll()])
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  /** Archive a client. Its running timers stop first. Its tasks stay as they
   *  are; the player no longer offers them (`useOfferedTask`). */
  async function archive(id: string) {
    error.value = null
    try {
      const repo = await getRepository()
      const projects = await repo.listAllProjects()
      await useTimerStore().stopInProjects(
        new Set(projects.filter((p) => p.clientId === id).map((p) => p.id)),
      )
      await repo.archiveClient(id)
      await Promise.all([load(), loadAll()])
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  async function remove(id: string) {
    error.value = null
    try {
      const repo = await getRepository()
      await repo.deleteClient(id)
      const notes = useNotesStore()
      // the client's notes went with it; read them only if they were read before
      await Promise.all([load(), loadAll(), notes.loaded ? notes.load() : undefined])
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  return {
    items,
    allItems,
    lookup,
    allLoaded,
    loading,
    loaded,
    error,
    load,
    loadAll,
    create,
    update,
    archive,
    remove,
  }
})
