import { defineStore } from 'pinia'
import { ref } from 'vue'
import { getRepository } from '@/storage'
import type { DateRange, TimeEntry } from '@/domain/types'
import type { EntryPatch } from '@/storage/Repository'
import { usePlanStore } from './plan'

export const useEntriesStore = defineStore('entries', () => {
  const items = ref<TimeEntry[]>([])
  const loading = ref(false)
  const error = ref<string | null>(null)
  // Whichever page mounted last set this by calling `load` — dashboard and
  // TitleBar load today's range, history.vue loads whatever it shows. `reload`
  // re-reads exactly that range, mirroring `useTasksStore`'s `projectId`/`reload`.
  const currentRange = ref<DateRange | null>(null)

  async function load(range: DateRange) {
    currentRange.value = range
    loading.value = true
    error.value = null
    try {
      const repo = await getRepository()
      items.value = await repo.listEntries(range)
    } catch (e) {
      error.value = (e as Error).message
    } finally {
      loading.value = false
    }
  }

  /** Re-reads the range last passed to `load` — a no-op before anything has
   *  ever been loaded, since there is nothing on screen yet to refresh. */
  async function reload() {
    if (currentRange.value) await load(currentRange.value)
  }

  async function update(id: string, patch: EntryPatch, baseline: EntryPatch, range: DateRange) {
    // the task it was on and the one it moves to: both must be editable
    const plan = usePlanStore()
    const was = baseline.taskId ?? items.value.find((e) => e.id === id)?.taskId
    if (was) plan.guardTask(was)
    if (patch.taskId) plan.guardTask(patch.taskId)
    error.value = null
    try {
      const repo = await getRepository()
      await repo.updateEntry(
        id,
        patch,
        baseline, // what the dialog was opened with - never `patch`, or nothing is written
      )
      await load(range)
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  async function remove(id: string, range: DateRange) {
    error.value = null
    try {
      const repo = await getRepository()
      await repo.deleteEntry(id)
      await load(range)
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  return { items, loading, error, load, reload, update, remove }
})
