<script setup lang="ts">
import { computed } from 'vue'
import { X } from '@lucide/vue'
import { useSettingsStore } from '@/stores/settings'
import { useFormat } from '@/composables/useFormat'
import type { DayNode } from '@/utils/activityTree'
import type { DayTaskRow } from '@/composables/useDashboardStats'

const props = defineProps<{ day: DayNode; rows: DayTaskRow[] }>()
const emit = defineEmits<{ select: [string]; close: [] }>()

const settings = useSettingsStore()
const fmt = useFormat()

const dateLabel = computed(() =>
  new Intl.DateTimeFormat(settings.locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
  }).format(new Date(props.day.date + 'T00:00')),
)
</script>

<template>
  <div class="overlay" @click.self="emit('close')">
    <div class="dialog card stack" role="dialog" aria-modal="true" data-test="day-tasks-modal">
      <header class="head">
        <h2 class="title">
          {{ dateLabel }} <span class="total">· {{ fmt.duration(day.ms) }}</span>
        </h2>
        <button
          class="icon"
          :title="$t('common.close')"
          data-test="day-tasks-close"
          @click="emit('close')"
        >
          <X :size="18" />
        </button>
      </header>

      <p v-if="rows.length === 0" class="muted" data-test="day-tasks-empty">
        {{ $t('dashboard.dayTasksEmpty') }}
      </p>
      <ul v-else class="task-list">
        <li v-for="row in rows" :key="row.taskId">
          <button class="task-row" data-test="day-task-row" @click="emit('select', row.taskId)">
            <span class="task-title">{{ row.title }}</span>
            <span class="task-total">{{ fmt.duration(row.ms) }}</span>
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(20, 28, 44, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 50;
}
.dialog {
  max-width: 460px;
  width: calc(100% - var(--space-8));
  max-height: calc(100vh - var(--space-8));
  overflow-y: auto;
}
.head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.title {
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  word-break: break-word;
  font-size: 1.05rem;
}
.title .total {
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
  font-weight: 400;
}
.icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.icon:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.task-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.task-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  width: 100%;
  padding: var(--space-2) var(--space-3);
  background: none;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  color: inherit;
  font: inherit;
  font-weight: 400;
  text-align: left;
  cursor: pointer;
}
.task-row:hover {
  background: var(--surface-hover);
}
.task-title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.task-total {
  flex: none;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}
</style>
