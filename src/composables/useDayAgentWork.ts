import { computed, ref, watch, type Ref } from 'vue'
import { getRepository } from '@/storage'
import type { AgentWork } from '@/domain/types'
import { useSyncStore } from '@/stores/sync'
import { sumAgentWork } from '@/utils/agentWork'
import { groupAgentWorkByTask } from '@/utils/dayReview'
import { createLogger } from '@/utils/log'

const log = createLogger('agent-work')

/**
 * What coding agents did on the day under review, one group per task. Their
 * time and tokens, never the person's working time.
 */
export function useDayAgentWork(day: Ref<string>) {
  const sync = useSyncStore()
  const rows = ref<AgentWork[]>([])

  // Only the newest load may write: a slow answer for the day before must
  // never show on the next one.
  let request = 0
  async function reload(): Promise<void> {
    const mine = ++request
    try {
      const found = await (await getRepository()).listAgentWork(day.value, day.value)
      if (mine === request) rows.value = found
    } catch (e) {
      if (mine === request) rows.value = []
      log.error('could not read agent work for the day', e)
    }
  }
  watch(day, reload, { immediate: true })
  // read straight from the repository, which no store reloads after a sync
  watch(() => sync.revision, reload)

  const groups = computed(() => groupAgentWorkByTask(rows.value))
  const totals = computed(() => sumAgentWork(rows.value))
  return { groups, totals }
}
