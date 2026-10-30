<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { getRepository } from '@/storage'
import type { AgentWork } from '@/domain/types'
import { useSyncStore } from '@/stores/sync'
import { byAgent } from '@/utils/agentWork'
import { useAgentWorkFormat } from '@/composables/useAgentWorkFormat'
import { createLogger } from '@/utils/log'

/**
 * A row of the task's details list: what each coding agent did on this task,
 * all days added up. Nothing at all when no agent worked on it.
 */
const props = defineProps<{ taskId: string }>()

const log = createLogger('agent-work')
const sync = useSyncStore()
const format = useAgentWorkFormat()
const rows = ref<AgentWork[]>([])

// Only the newest load may write: a slow answer for the previous task must
// never show on the next one.
let request = 0
async function load(): Promise<void> {
  const mine = ++request
  try {
    const found = await (await getRepository()).listAgentWorkForTask(props.taskId)
    if (mine === request) rows.value = found
  } catch (e) {
    log.error('could not read agent work for the task', e)
  }
}

watch(() => props.taskId, load, { immediate: true })
// read straight from the repository, which no store reloads after a sync
watch(() => sync.revision, load)

const lines = computed(() =>
  [...byAgent(rows.value)].map(([agent, totals]) => ({ agent, text: format.line(agent, totals) })),
)
</script>

<template>
  <template v-if="lines.length">
    <dt class="agent-dt">{{ $t('agentWork.title') }}</dt>
    <dd class="agent-dd">
      <span v-for="l in lines" :key="l.agent" class="agent-line" data-test="task-agent-line">
        {{ l.text }}
      </span>
    </dd>
  </template>
</template>

<style scoped>
/* the details list's own row look (TaskDetails .meta): a fragment does not
   take the parent's scoped styles */
.agent-dt {
  color: var(--text-muted);
  font-size: 0.85rem;
}
.agent-dd {
  margin: 0;
  display: flex;
  flex-direction: column;
  font-variant-numeric: tabular-nums;
  overflow-wrap: break-word;
  min-width: 0;
}
</style>
