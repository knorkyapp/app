import { ref, watch, type Ref } from 'vue'
import { getRepository } from '@/storage'
import { createLogger } from '@/utils/log'

const log = createLogger('task-fields')

/**
 * The ids of the tasks whose task fields hold the query: the task search's
 * other source beside titles and issue ids. The values are not in any store,
 * so they are asked for as the query changes; only the newest answer counts.
 */
export function useFieldTextMatches(query: Ref<string>) {
  const ids = ref<Set<string>>(new Set())
  let request = 0

  watch(
    query,
    async (q) => {
      const mine = ++request
      try {
        const found = q.trim() ? await (await getRepository()).taskIdsWithFieldText(q) : []
        if (mine === request) ids.value = new Set(found)
      } catch (e) {
        log.error('could not search the task fields', e)
      }
    },
    { immediate: true },
  )

  return ids
}
