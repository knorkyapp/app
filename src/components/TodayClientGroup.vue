<script setup lang="ts">
import { CircleCheck } from '@lucide/vue'
import { useFormat } from '@/composables/useFormat'
import GoalDots from '@/components/GoalDots.vue'
import type { TodayClientGroup, TodayRow } from '@/composables/useTodayByClient'

// One client in the day's breakdown: its time today and its goal circles,
// then its tasks. A task row is a button; what a click does is the owner's.
defineProps<{ group: TodayClientGroup }>()
const emit = defineEmits<{ pick: [row: TodayRow] }>()
const fmt = useFormat()
</script>

<template>
  <section class="group" data-test="today-client">
    <header class="client">
      <span v-if="group.color" class="swatch" :style="{ background: group.color }" />
      <span class="client-name" data-test="today-client-name">
        {{ group.name ?? $t('nav.noClient') }}
      </span>
      <strong class="client-time" data-test="today-client-time">
        {{ fmt.duration(group.ms) }}
      </strong>
      <GoalDots v-if="group.goals.length" :goals="group.goals" :done-ms="group.ms" />
    </header>
    <ul>
      <li v-for="r in group.rows" :key="r.taskId">
        <button
          class="row"
          :class="{ done: r.done }"
          data-test="today-task"
          :disabled="!r.known"
          :title="r.known ? $t(r.done ? 'top.todayShowDone' : 'top.todayOpenTask') : undefined"
          @click="emit('pick', r)"
        >
          <CircleCheck v-if="r.done" class="td-check" :size="14" :aria-label="$t('tasks.done')" />
          <span class="td-name">{{ r.title }}</span>
          <span class="td-time">{{ fmt.duration(r.ms) }}</span>
        </button>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.client {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
}
.swatch {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  box-shadow: inset 0 -1px 1px color-mix(in srgb, black 30%, transparent);
}
.client-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.78rem;
  font-weight: 600;
  letter-spacing: 0.02em;
  color: var(--text-muted);
}
.client-time {
  flex: 0 0 auto;
  font-variant-numeric: tabular-nums;
}
ul {
  list-style: none;
  margin: 0;
  padding: 0 0 0 var(--space-3);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  min-height: 32px;
  padding: var(--space-1) var(--space-2);
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.row:hover:not(:disabled),
.row:focus-visible {
  background: var(--surface-hover);
  box-shadow: inset 0 1px 0 color-mix(in srgb, white 6%, transparent);
}
.row:disabled {
  cursor: default;
}
.row.done .td-name {
  color: var(--text-muted);
}
.td-check {
  flex: 0 0 auto;
  color: var(--text-muted);
}
.td-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}
.td-time {
  flex: 0 0 auto;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}
</style>
