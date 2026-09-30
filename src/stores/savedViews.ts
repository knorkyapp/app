import { defineStore } from 'pinia'
import { ref } from 'vue'
import { getRepository } from '@/storage'
import type { NewSavedView, SavedView } from '@/domain/types'
import type { StoredSavedView } from '@/storage/Repository'
import { entryQuerySchema, reportModeSchema, savedViewGroupBySchema } from '@/domain/schemas'
import { useToastsStore } from '@/stores/toasts'
import { i18n } from '@/i18n'

/**
 * A stored row is only a SavedView once both untrusted columns validate. The
 * adapter does structural conversion only (parse JSON, split a string) and
 * never judges the content — this is the one place that does.
 */
function validate(row: StoredSavedView): SavedView | null {
  const query = entryQuerySchema.safeParse(row.query)
  const groupBy = savedViewGroupBySchema.safeParse(row.groupBy)
  if (!query.success || !groupBy.success) return null
  // `mode` arrived after the first saved views shipped, so an older row has
  // none. That is not corruption — it degrades to Overview, the only mode
  // those views could have been saved in, rather than dropping the row.
  const mode = reportModeSchema.safeParse(row.mode)
  return {
    ...row,
    query: query.data,
    groupBy: groupBy.data,
    mode: mode.success ? mode.data : 'overview',
  }
}

export const useSavedViewsStore = defineStore('savedViews', () => {
  const items = ref<SavedView[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)

  async function load() {
    loading.value = true
    error.value = null
    try {
      const repo = await getRepository()
      const rows = await repo.listSavedViews()
      const valid = rows.map(validate).filter((v): v is SavedView => v !== null)
      // one toast for the whole batch: a corrupt database must not produce a toast storm
      if (valid.length < rows.length) {
        useToastsStore().show({
          message: i18n.global.t('report.views.invalidSkipped', {
            count: rows.length - valid.length,
          }),
        })
      }
      items.value = valid
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      loading.value = false
    }
  }

  async function create(input: NewSavedView) {
    error.value = null
    try {
      const repo = await getRepository()
      await repo.createSavedView(input)
      await load()
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  async function update(view: SavedView, baseline: SavedView) {
    error.value = null
    try {
      const repo = await getRepository()
      await repo.updateSavedView(
        view,
        baseline, // what the caller loaded - never `view`, or nothing is written
      )
      await load()
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  async function remove(id: string) {
    error.value = null
    try {
      const repo = await getRepository()
      await repo.deleteSavedView(id)
      await load()
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  /**
   * The views belonging to one workspace, in their stored order.
   *
   * Every surface that shows views is workspace-shaped — the report menu
   * follows the selected workspace, the sidebar hangs them under theirs — so
   * nothing outside this store should be reading the unscoped list.
   */
  function forWorkspace(workspaceId: string): SavedView[] {
    return items.value.filter((v) => v.workspaceId === workspaceId)
  }

  return { items, loading, error, load, create, update, remove, forWorkspace }
})
