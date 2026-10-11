import { defineStore } from 'pinia'
import { ref } from 'vue'
import { getRepository } from '@/storage'
import type { Workspace, NewWorkspace } from '@/domain/types'
import { i18n } from '@/i18n'

export const useWorkspacesStore = defineStore('workspaces', () => {
  const items = ref<Workspace[]>([]) // active only
  const allItems = ref<Workspace[]>([]) // active + archived, active first
  const lookup = ref<Map<string, Workspace>>(new Map())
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
    try {
      const repo = await getRepository()
      const all = await repo.listAllWorkspaces()
      lookup.value = new Map(all.map((w) => [w.id, w]))
      // active first, archived last (stable within each group)
      allItems.value = all.slice().sort((a, b) => Number(a.archived) - Number(b.archived))
    } catch (e) {
      error.value = (e as Error).message
    }
  }

  async function create(input: NewWorkspace) {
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
      await Promise.all([load(), loadAll()])
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  async function ensureDefault(): Promise<Workspace> {
    await loadAll()
    const existing = allItems.value[0]
    if (existing) return existing
    // in the user's language; the seed check knows every translation of it
    return await create({ name: i18n.global.t('workspace.defaultName'), color: '#3257e8' })
  }

  return {
    items,
    allItems,
    lookup,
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
