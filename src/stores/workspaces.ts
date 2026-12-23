import { defineStore } from 'pinia'
import { usePlanStore } from '@/stores/plan'
import { onlyTidies } from '@/capabilities/tidyOnly'
import { ref } from 'vue'
import { getRepository } from '@/storage'
import { forgetReadsUnderWay } from '@/storage/sql/sharedReads'
import type { Workspace, NewWorkspace } from '@/domain/types'
import { i18n } from '@/i18n'
import { useNotesStore } from '@/stores/notes'

export const useWorkspacesStore = defineStore('workspaces', () => {
  const items = ref<Workspace[]>([]) // active only
  const allItems = ref<Workspace[]>([]) // active + archived, active first
  const lookup = ref<Map<string, Workspace>>(new Map())
  /** Set once `lookup` has been read: before that, a workspace missing from it says nothing. */
  const allLoaded = ref(false)
  let latestLoadAll = 0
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
      items.value = await repo.listWorkspaces()
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      loading.value = false
      loaded.value = true
    }
  }

  async function loadAll() {
    // Reads can finish out of order: one begun before a save must not overwrite
    // what a read after it found, or the saved value looks lost until the next load.
    const thisLoad = ++latestLoadAll
    try {
      const repo = await getRepository()
      const all = await repo.listAllWorkspaces()
      if (thisLoad !== latestLoadAll) return
      lookup.value = new Map(all.map((w) => [w.id, w]))
      // active first, archived last (stable within each group)
      allItems.value = all.slice().sort((a, b) => Number(a.archived) - Number(b.archived))
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      if (thisLoad === latestLoadAll) allLoaded.value = true
    }
  }

  async function create(input: NewWorkspace) {
    usePlanStore().guardCreate('workspace')
    error.value = null
    try {
      const repo = await getRepository()
      const created = await repo.createWorkspace(input)
      await Promise.all([load(), loadAll()])
      return created
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  async function update(workspace: Workspace, baseline: Workspace) {
    // "in daily total" and archiving stay possible on a read-only workspace
    if (!onlyTidies(workspace, baseline)) usePlanStore().guardWorkspace(workspace.id)
    error.value = null
    try {
      const repo = await getRepository()
      await repo.updateWorkspace(
        workspace,
        baseline, // what the caller loaded - never `workspace`, or nothing is written
      )
      await Promise.all([load(), loadAll()])
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  async function archive(id: string) {
    error.value = null
    try {
      const repo = await getRepository()
      await repo.archiveWorkspace(id)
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
      await repo.deleteWorkspace(id)
      const notes = useNotesStore()
      // the workspace's notes went with it; read them only if they were read before
      await Promise.all([load(), loadAll(), notes.loaded ? notes.load() : undefined])
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  /**
   * The first workspace, made when there is none. Reads for itself and throws
   * when it cannot: `loadAll` keeps an error to itself and gives way to a newer
   * read, and its empty list then would look like an account without any.
   */
  async function ensureDefault(): Promise<Workspace> {
    await loadAll()
    // the last thing before making one, so what arrived until now counts
    forgetReadsUnderWay() // one begun before the first sync landed found nothing
    const all = await (await getRepository()).listAllWorkspaces()
    const existing = all.find((w) => !w.archived) ?? all[0]
    if (existing) return existing
    // in the user's language; the seed check knows every translation of it
    return await create({ name: i18n.global.t('workspace.defaultName'), color: '#3257e8' })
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
    ensureDefault,
  }
})
