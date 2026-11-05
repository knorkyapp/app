import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useToastsStore } from '@/stores/toasts'
import { createLogger } from '@/utils/log'

const log = createLogger('today')

/**
 * Saves "not in daily total" from the day's breakdown. A failed save says so in
 * a toast and leaves the store as it was, so the switch goes back by itself.
 */
export function useDailyTotalMark() {
  const workspaces = useWorkspacesStore()
  const toasts = useToastsStore()
  const { t } = useI18n()

  const savingIds = ref<ReadonlySet<string>>(new Set())
  const isSaving = (id: string) => savingIds.value.has(id)

  async function markWorkspace(id: string, notInDailyTotal: boolean): Promise<void> {
    const workspace = workspaces.lookup.get(id)
    if (!workspace || isSaving(id)) return
    savingIds.value = new Set([...savingIds.value, id])
    try {
      await workspaces.update({ ...workspace, notInDailyTotal }, workspace)
    } catch (e) {
      log.error('could not save "not in daily total"', e)
      toasts.show({ message: t('top.inDailyTotalFailed', { message: (e as Error).message }) })
    } finally {
      savingIds.value = new Set([...savingIds.value].filter((saving) => saving !== id))
    }
  }

  return { markWorkspace, isSaving }
}
