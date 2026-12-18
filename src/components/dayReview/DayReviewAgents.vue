<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { LINE_SEPARATOR, useAgentWorkFormat } from '@/composables/useAgentWorkFormat'
import type { AgentTotals } from '@/utils/agentWork'
import type { DayAgentGroup } from '@/utils/dayReview'
import type { Task } from '@/domain/types'
import BaseButton from '@/components/ui/BaseButton.vue'

// What the coding agents did on the day, under the day's tasks: their total,
// then one entry per task with each agent's time, tokens and price. Kept apart
// from the person's time above, and says so. A task links to its page.
const props = defineProps<{
  groups: readonly DayAgentGroup[]
  totals: AgentTotals
  taskOf: (taskId: string) => Task | null
  /** The task's colour in the list above, if it is there. */
  colorOf: (taskId: string) => string | null
  highlighted: string | null
}>()
const emit = defineEmits<{ open: [taskId: string]; hover: [taskId: string | null] }>()

const { t } = useI18n()
const format = useAgentWorkFormat()

const summary = computed(() =>
  [
    format.time(props.totals.workMs),
    format.tokensText(props.totals.tokens),
    format.price(props.totals),
  ]
    .filter((p): p is string => p !== null)
    .join(LINE_SEPARATOR),
)
const entries = computed(() =>
  props.groups.map((g) => {
    const task = g.taskId ? props.taskOf(g.taskId) : null
    return {
      key: g.taskId ?? '',
      taskId: task ? g.taskId : null,
      title: g.taskId ? task?.title.trim() || t('common.unnamedTask') : t('dayReview.agentsNoTask'),
      color: (g.taskId && props.colorOf(g.taskId)) || 'var(--text-muted)',
      lines: g.agents.map((a) => ({ agent: a.agent, parts: format.lineParts(a.agent, a.totals) })),
    }
  }),
)
</script>

<template>
  <section v-if="groups.length" class="day-agents" data-test="day-review-agents">
    <div class="head">
      <h3 class="title">{{ $t('agentWork.title') }}</h3>
      <span class="summary" data-test="day-review-agents-total">{{ summary }}</span>
    </div>
    <ul class="groups">
      <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -- hover only lights the same task elsewhere; nothing happens that the list does not already say -->
      <li
        v-for="e in entries"
        :key="e.key"
        class="group"
        :class="{ active: e.taskId !== null && e.taskId === highlighted }"
        data-test="day-review-agent-group"
        @mouseenter="emit('hover', e.taskId)"
        @mouseleave="emit('hover', null)"
      >
        <span class="dot" :style="{ background: e.color }" />
        <div class="body">
          <BaseButton
            v-if="e.taskId"
            variant="plain"
            class="task"
            data-test="day-review-agent-task"
            :title="$t('dayReview.openTask', { task: e.title })"
            @click="emit('open', e.taskId)"
          >
            {{ e.title }}
          </BaseButton>
          <span v-else class="task muted">{{ e.title }}</span>
          <p v-for="l in e.lines" :key="l.agent" class="line" data-test="day-review-agent-line">
            <template v-for="(part, i) in l.parts" :key="i">
              <span v-if="i > 0">{{ LINE_SEPARATOR }}</span>
              <span class="part">{{ part }}</span>
            </template>
          </p>
        </div>
      </li>
    </ul>
    <p class="note">{{ $t('agentWork.note') }}</p>
  </section>
</template>

<style scoped>
.day-agents {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding-top: var(--space-2);
}
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-1) var(--space-2);
  padding: 0 var(--space-1);
}
.title {
  margin: 0;
  font-size: 0.85rem;
  font-weight: 600;
}
.summary {
  font-size: 0.8rem;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}
.groups {
  list-style: none;
  margin: 0;
  padding: 0;
}
.group {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-1);
  border-bottom: 1px solid var(--border);
  border-radius: 4px;
  transition: background 0.12s;
}
.group.active {
  background: var(--surface-hover);
}
.dot {
  flex: none;
  width: 8px;
  height: 8px;
  margin-top: 6px;
  border-radius: 50%;
}
.body {
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  min-width: 0;
}
.task {
  max-width: 100%;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font-weight: 400;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.875rem;
  text-align: left;
}
.task:is(button):hover {
  text-decoration: underline;
}
.line {
  margin: 0;
  font-size: 0.78rem;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  overflow-wrap: break-word;
}
/* a line wraps between its parts first */
.part {
  display: inline-block;
  max-width: 100%;
}
.note {
  margin: 0;
  padding: 0 var(--space-1);
  font-size: 0.75rem;
  color: var(--text-muted);
}
</style>
