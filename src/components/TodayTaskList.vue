<script setup lang="ts">
import { CircleCheck } from '@lucide/vue'
import { useFormat } from '@/composables/useFormat'
import type { TodayRow } from '@/composables/useTodayByClient'
import BaseButton from '@/components/ui/BaseButton.vue'

// Tasks in the day's breakdown. A row is a button; what a click does is the owner's.
defineProps<{ rows: TodayRow[] }>()
const emit = defineEmits<{ pick: [row: TodayRow] }>()
const fmt = useFormat()
</script>

<template>
  <ul>
    <li v-for="r in rows" :key="r.taskId">
      <BaseButton
        variant="plain"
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
      </BaseButton>
    </li>
  </ul>
</template>

<style scoped>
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
