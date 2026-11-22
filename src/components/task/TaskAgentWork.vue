<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { getRepository } from '@/storage'
import type { AgentWork, TimeEntry } from '@/domain/types'
import { useSyncStore } from '@/stores/sync'
import { useTimerStore } from '@/stores/timer'
import { useFormat } from '@/composables/useFormat'
import { agentLabel, byAgent } from '@/utils/agentWork'
import { compareAgentWork, type CompareGroup } from '@/utils/agentCompare'
import { LINE_SEPARATOR, useAgentWorkFormat } from '@/composables/useAgentWorkFormat'
import { localDateKey } from '@/utils/contributions'
import { monthRange } from '@/utils/workGoal'
import { clockNow } from '@/utils/clock'
import { createLogger } from '@/utils/log'

/**
 * A section of the task's details: your time on the task next to the coding
 * agents' time, this month and in total, as bars on one scale. Never one sum:
 * the agents' time is not yours. Nothing at all when no agent worked on it.
 * A to-do holds no time of yours, so it shows the agents alone.
 */
const props = defineProps<{ taskId: string; entries: TimeEntry[]; timed: boolean }>()

const { t } = useI18n()
const log = createLogger('agent-work')
const sync = useSyncStore()
const timer = useTimerStore()
const format = useAgentWorkFormat()
const { numberLocale } = useFormat()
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

// as the task's history counts it: a running entry with its live share
function entryMs(e: TimeEntry): number {
  if (e.endTime !== null) return e.durationMs
  return timer.liveCreditedFor(e.id, clockNow()) || e.durationMs
}

const compare = computed(() => {
  const range = monthRange(new Date(clockNow()))
  const lastDay = new Date(range.toMs)
  lastDay.setDate(lastDay.getDate() - 1)
  const month = { from: localDateKey(new Date(range.fromMs)), to: localDateKey(lastDay) }
  const you = props.timed
    ? props.entries.map((e) => ({ day: localDateKey(new Date(e.startTime)), ms: entryMs(e) }))
    : []
  return compareAgentWork(rows.value, you, month)
})

const groups = computed(() => {
  const c = compare.value
  const total = { key: 'total', label: t('agentWork.total'), group: c.total }
  return c.monthDiffers
    ? [{ key: 'month', label: t('agentWork.month'), group: c.month }, total]
    : [total]
})

/**
 * The agents' total time against yours: "3.2× your time" from as much as
 * yours up, "14% of your time" below it; none under one percent.
 */
const ratioText = computed(() => {
  const ratio = compare.value.ratio
  if (ratio === null || ratio < 0.005) return null
  if (ratio >= 1) {
    const n = new Intl.NumberFormat(numberLocale.value, { maximumFractionDigits: 1 }).format(ratio)
    return t('agentWork.ratio', { n })
  }
  const n = new Intl.NumberFormat(numberLocale.value, { style: 'percent' }).format(ratio)
  return t('agentWork.ratioShare', { n })
})

const width = (ms: number) => {
  const scale = compare.value.scaleMs
  return scale > 0 ? `${(ms / scale) * 100}%` : '0%'
}
/** An agent's colour, by its place in the agents' order. */
const colorOf = (i: number) => `var(--agent-${(i % 4) + 1})`

function agentsLabel(g: CompareGroup): string {
  const parts = g.agents
    .filter((s) => s.ms > 0)
    .map((s) => `${agentLabel(s.agent)} ${format.time(s.ms)}`)
  return `${t('agentWork.agents')} ${format.time(g.agentMs)}: ${parts.join(', ')}`
}

/** Each agent's total tokens and price, in the agents' order. */
const legend = computed(() => {
  const totals = byAgent(rows.value)
  return compare.value.agents.map((agent) => {
    const sum = totals.get(agent)!
    const parts = [agentLabel(agent), format.tokensText(sum.tokens), format.price(sum)]
    return { agent, text: parts.filter((p): p is string => p !== null).join(LINE_SEPARATOR) }
  })
})
</script>

<template>
  <section v-if="rows.length" class="agent-compare" data-test="task-agent-work">
    <div class="ac-head">
      <h3 class="ac-title">{{ $t(timed ? 'agentWork.compareTitle' : 'agentWork.title') }}</h3>
      <span v-if="ratioText" class="ac-ratio" data-test="agent-ratio">{{ ratioText }}</span>
    </div>
    <div v-for="g in groups" :key="g.key" class="ac-group" :data-test="`agent-group-${g.key}`">
      <span class="ac-period">{{ g.label }}</span>
      <div class="ac-rows">
        <template v-if="timed">
          <span class="ac-who">{{ $t('agentWork.you') }}</span>
          <div
            class="ac-track"
            role="img"
            :aria-label="`${$t('agentWork.you')} ${format.time(g.group.youMs)}`"
          >
            <span class="ac-seg ac-you" :style="{ width: width(g.group.youMs) }" />
          </div>
          <span class="ac-time" data-test="agent-you-time">{{ format.time(g.group.youMs) }}</span>
        </template>
        <span class="ac-who">{{ $t('agentWork.agents') }}</span>
        <div class="ac-track" role="img" :aria-label="agentsLabel(g.group)">
          <template v-for="(s, i) in g.group.agents" :key="s.agent">
            <span
              v-if="s.ms > 0"
              class="ac-seg"
              data-test="agent-seg"
              :style="{ width: width(s.ms), background: colorOf(i) }"
            />
          </template>
        </div>
        <span class="ac-time" data-test="agent-agents-time">{{
          format.time(g.group.agentMs)
        }}</span>
      </div>
    </div>
    <ul class="ac-legend">
      <li v-if="timed">
        <span class="ac-key ac-you" aria-hidden="true" />{{ $t('agentWork.yourTime') }}
      </li>
      <li v-for="(a, i) in legend" :key="a.agent" data-test="agent-legend">
        <span class="ac-key" aria-hidden="true" :style="{ background: colorOf(i) }" />{{ a.text }}
      </li>
    </ul>
  </section>
</template>

<style scoped>
/* the agents' colours: the accent first, then three that differ from it and
   from each other in lightness too */
.agent-compare {
  --agent-1: var(--primary);
  --agent-2: #c96a1c;
  --agent-3: #8b5cf6;
  --agent-4: #0e9f9a;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.ac-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}
/* labelled like the task's history above it */
.ac-title {
  margin: 0;
  font-size: 0.85rem;
  font-weight: 400;
  color: var(--text-muted);
}
.ac-ratio {
  padding: 2px var(--space-3);
  border-radius: 999px;
  background: var(--text);
  color: var(--bg);
  font-size: 0.8rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.ac-group {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.ac-period {
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-muted);
}
.ac-rows {
  display: grid;
  grid-template-columns: max-content minmax(0, 1fr) max-content;
  align-items: center;
  gap: var(--space-1) var(--space-3);
  font-size: 0.85rem;
  font-variant-numeric: tabular-nums;
}
.ac-track {
  display: flex;
  height: 14px;
  border-radius: 3px;
  overflow: hidden;
}
/* a sliver of time still shows */
.ac-seg {
  flex: none;
  min-width: 3px;
  height: 100%;
}
.ac-you {
  background: var(--success);
}
.ac-time {
  text-align: right;
  font-weight: 600;
}
.ac-legend {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-4);
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.8rem;
  color: var(--text-muted);
}
.ac-legend li {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}
.ac-key {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 2px;
}
</style>
