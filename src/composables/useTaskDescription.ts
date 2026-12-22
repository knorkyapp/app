import { computed, ref, watch } from 'vue'
import type { Task } from '@/domain/types'
import { getRepository } from '@/storage'
import { useTasksStore } from '@/stores/tasks'
import { useSyncedChange } from './useSyncedChange'
import { createLogger } from '@/utils/log'

const log = createLogger('tasks')

/**
 * The description of the task a screen has open, to read and edit. No list of
 * tasks carries it (`TaskEdit`), so it is read here.
 *
 * `ready` once it is there: a field shown before could be saved over a text
 * nobody has seen.
 */
export function useTaskDescription(task: () => Task) {
  const tasks = useTasksStore()
  const description = ref('')
  /** The text as read or last saved; null until the first read is in. */
  const stored = ref<string | null>(null)

  // only the newest read counts, and none begun before a save
  let request = 0
  async function load(): Promise<void> {
    const mine = ++request
    try {
      const text = await (await getRepository()).taskDescription(task().id)
      if (mine !== request) return
      // words typed and not saved yet stay
      if (stored.value === null || description.value === stored.value) description.value = text
      stored.value = text
    } catch (e) {
      log.error('could not read the description', e)
    }
  }

  async function save(): Promise<void> {
    const [before, after] = [stored.value, description.value]
    if (before === null || after === before) return
    const edited = task()
    await tasks.update({ ...edited, notes: after }, { ...edited, notes: before })
    if (task().id !== edited.id) return
    request++
    stored.value = after
  }

  watch(
    () => task().id,
    () => {
      stored.value = null
      void load()
    },
    { immediate: true },
  )
  useSyncedChange(['tasks'], load)

  return { description, ready: computed(() => stored.value !== null), save }
}
