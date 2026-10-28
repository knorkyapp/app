import { ref, watch } from 'vue'
import { getRepository } from '@/storage'
import { useSyncStore } from '@/stores/sync'

/**
 * One task's custom field values, by field id. Loaded when the task changes,
 * and again when sync brings another device's change: the values are read
 * straight from the repository, which no store reloads.
 */
export function useTaskFieldValues(taskId: () => string) {
  const sync = useSyncStore()
  const values = ref<Map<string, string>>(new Map())
  // Only the newest load may write: a slow answer for the previous task must
  // never show on the next one.
  let request = 0

  async function reload(): Promise<void> {
    const mine = ++request
    const id = taskId()
    const rows = await (await getRepository()).listTaskFieldValues(id)
    if (mine !== request) return
    values.value = new Map(rows.map((v) => [v.fieldId, v.value]))
  }

  /** Writes one value (`null` clears it), then reads the task's values again. */
  async function set(fieldId: string, value: string | null): Promise<void> {
    await (await getRepository()).setTaskFieldValue(taskId(), fieldId, value)
    await reload()
  }

  watch(taskId, () => void reload(), { immediate: true })
  watch(
    () => sync.revision,
    () => void reload(),
  )

  return { values, set, reload }
}
