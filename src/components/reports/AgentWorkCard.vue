<script setup lang="ts">
import { computed, watch } from 'vue'
import { useAgentWork } from '@/composables/useAgentWork'
import { LINE_SEPARATOR, useAgentWorkFormat } from '@/composables/useAgentWorkFormat'
import type { ReportScope } from '@/utils/reportScope'

/**
 * What coding agents did in the report's scope: their time, tokens and an
 * estimated price, today, this week and this month. Kept apart from the
 * person's own figures, and says so: none of it is their working time.
 */
const props = defineProps<{ scope: ReportScope }>()
// once its first read is in, shown or not: a page can wait for it
const emit = defineEmits<{ ready: [] }>()

const { today, week, month, agents, hasAny, loaded } = useAgentWork(() => props.scope)
watch(loaded, (done) => done && emit('ready'), { immediate: true })
const format = useAgentWorkFormat()

const columns = computed(() => [
  { key: 'today', label: 'agentWork.today', totals: today.value },
  { key: 'week', label: 'agentWork.week', totals: week.value },
  { key: 'month', label: 'agentWork.month', totals: month.value },
])
const lines = computed(() =>
  [...agents.value].map(([agent, totals]) => ({ agent, parts: format.lineParts(agent, totals) })),
)
</script>

<template>
  <div v-if="hasAny" class="card stack agent-card" data-test="agent-work-card">
    <h2 class="agent-title">{{ $t('agentWork.title') }}</h2>
    <div class="agent-columns">
      <div v-for="c in columns" :key="c.key" class="agent-col" :data-test="`agent-${c.key}`">
        <span class="agent-label">{{ $t(c.label) }}</span>
        <span class="agent-time">{{ format.time(c.totals.workMs) }}</span>
        <span class="agent-sub">{{ format.tokensText(c.totals.tokens) }}</span>
        <span v-if="format.price(c.totals)" class="agent-sub">{{ format.price(c.totals) }}</span>
      </div>
    </div>
    <ul class="agent-lines">
      <li v-for="l in lines" :key="l.agent" data-test="agent-line">
        <template v-for="(part, i) in l.parts" :key="i">
          <span v-if="i > 0">{{ LINE_SEPARATOR }}</span>
          <span class="agent-part" data-test="agent-line-part">{{ part }}</span>
        </template>
      </li>
    </ul>
    <p class="agent-note">
      {{ $t('agentWork.note') }}
      <template v-if="month.unpricedTokens > 0">{{ $t('agentWork.unpriced') }}</template>
    </p>
  </div>
</template>

<style scoped>
.agent-title {
  font-size: 1rem;
}
.agent-columns {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-3);
}
.agent-col {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.agent-label {
  font-size: 0.75rem;
  color: var(--text-muted);
}
.agent-time {
  font-size: 1.1rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.agent-sub {
  font-size: 0.8rem;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  overflow-wrap: break-word;
}
.agent-lines {
  margin: 0;
  padding: 0;
  list-style: none;
  font-size: 0.85rem;
  font-variant-numeric: tabular-nums;
  overflow-wrap: break-word;
}
/* a line wraps between its parts first: "≈" stays with its price. A part
   wider than the line still wraps inside its own box. */
.agent-part {
  display: inline-block;
  max-width: 100%;
}
.agent-note {
  margin: 0;
  font-size: 0.78rem;
  color: var(--text-muted);
}
</style>
