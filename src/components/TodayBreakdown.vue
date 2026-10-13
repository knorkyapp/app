<script setup lang="ts">
import { CircleCheck } from '@lucide/vue'
import { useFormat } from '@/composables/useFormat'

export interface TodayRow {
  taskId: string
  title: string
  ms: number
  known: boolean
  done: boolean
}

// Today's total broken down per task, under the title bar's day total. Every
// row is a button: what a click does is the owner's (TodayTotal), since the
// side panel it opens has to outlive this popup.
defineProps<{ totalMs: number; rows: TodayRow[] }>()
const emit = defineEmits<{ pick: [row: TodayRow] }>()
const fmt = useFormat()
</script>

<template>
  <div class="pop" data-test="today-pop" @click.stop>
    <div class="today-head">
      <span>{{ $t('top.workedToday') }}</span>
      <strong>{{ fmt.duration(totalMs) }}</strong>
    </div>
    <ul v-if="rows.length">
      <li v-for="r in rows" :key="r.taskId">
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
    <p v-else class="td-empty muted">{{ $t('top.todayEmpty') }}</p>
  </div>
</template>

<style scoped>
/* the breakdown, anchored to the right edge like the other title-bar popups */
.pop {
  position: absolute;
  top: calc(100% + 2px);
  right: 0;
  z-index: 50;
  min-width: 240px;
  max-width: 360px;
  padding: var(--space-2);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
}
/* on a phone the bar is too narrow to anchor to a button: the breakdown spans
   the screen under the title bar, like the client switcher's list */
@media (max-width: 640px) {
  .pop {
    position: fixed;
    top: calc(50px + var(--space-1));
    left: var(--space-2);
    right: var(--space-2);
    min-width: 0;
    max-width: none;
    max-height: 70vh;
    overflow-y: auto;
  }
}
.pop ul {
  list-style: none;
  margin: 0;
  padding: 0;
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
.today-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-3);
  padding: 0 var(--space-2) var(--space-2);
  margin-bottom: var(--space-1);
  border-bottom: 1px solid var(--border);
}
.today-head span {
  font-size: 0.7rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
}
.today-head strong {
  font-variant-numeric: tabular-nums;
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
.td-empty {
  margin: 0;
  padding: var(--space-1) var(--space-2);
  font-size: 0.85rem;
}
</style>
