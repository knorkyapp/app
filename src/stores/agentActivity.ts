import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref } from 'vue'
import { getRepository } from '@/storage'
import type { AgentAtWork } from '@/domain/types'
import { agentLabel } from '@/utils/agentWork'
import { clockNow, clockNowIso, onClockOffsetChange } from '@/utils/clock'
import { createLogger } from '@/utils/log'

const log = createLogger('agent-work')

/**
 * Which tasks a coding agent is working on right now, for the pulsing mark on
 * them. An agent's report says until when it counts as working; the one that
 * ends its turn takes that back, and arrives by sync (`reloadSynced`). For an
 * agent that stopped without a word, the time itself runs out here.
 */
export const useAgentActivityStore = defineStore('agentActivity', () => {
  const atWork = ref<AgentAtWork[]>([])
  let expiry: ReturnType<typeof setTimeout> | null = null

  /** The agents on each task, by display name. */
  const byTask = computed(() => {
    const names = new Map<string, string[]>()
    for (const { taskId, agent } of atWork.value) {
      names.set(taskId, [...(names.get(taskId) ?? []), agentLabel(agent)])
    }
    return names
  })

  /** The names of the agents working on the task, "Claude Code, Codex"; none: ''. */
  const agentsOn = (taskId: string): string => (byTask.value.get(taskId) ?? []).join(', ')

  function scheduleExpiry(): void {
    if (expiry) clearTimeout(expiry)
    expiry = null
    if (!atWork.value.length) return
    const next = Math.min(...atWork.value.map((a) => Date.parse(a.workingUntil)))
    expiry = setTimeout(expire, Math.max(0, next - clockNow()) + 1)
  }

  function expire(): void {
    atWork.value = atWork.value.filter((a) => Date.parse(a.workingUntil) > clockNow())
    scheduleExpiry()
  }

  // Only the newest load may write: a slow answer must not undo a newer one.
  let request = 0
  async function load(): Promise<void> {
    const mine = ++request
    try {
      const found = await (await getRepository()).listAgentsAtWork(clockNowIso())
      if (mine !== request) return
      atWork.value = found
      scheduleExpiry()
    } catch (e) {
      log.error('could not read which agents are at work', e)
    }
  }

  // the clock was corrected: who counts as at work, and for how long, was
  // worked out with the old time
  onScopeDispose(
    onClockOffsetChange(() => {
      if (request > 0) void load()
    }),
  )

  return { agentsOn, load }
})
