<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useTodayTotal } from '@/composables/useTodayTotal'
import { useFormat } from '@/composables/useFormat'
import LiveClock from '@/components/LiveClock.vue'

// The day's total in the title bar: "Work today" and a live clock, with the
// per-task breakdown behind a click. Lives beside the search icon rather than
// in the player pill, so it is there before the first timer of the day too.
const timer = useTimerStore()
const tasks = useTasksStore()
const { todayTotalMs, todayByTask } = useTodayTotal()
const fmt = useFormat()

const open = ref(false)
const root = ref<HTMLElement | null>(null)

async function toggle() {
  if (open.value) {
    open.value = false
    return
  }
  await tasks.loadTotals() // refresh today's per-task totals
  open.value = true
}

// close when clicking anywhere outside
function onDocClick(e: MouseEvent) {
  if (root.value && !root.value.contains(e.target as Node)) open.value = false
}
onMounted(() => document.addEventListener('click', onDocClick))
onUnmounted(() => document.removeEventListener('click', onDocClick))
</script>

<template>
  <div ref="root" class="today" :class="{ running: timer.runningEntries.length > 0 }">
    <button class="total" data-test="today-total" :title="$t('top.today')" @click="toggle">
      <span class="label" data-test="today-label">{{ $t('top.workToday') }}</span>
      <LiveClock :ms="todayTotalMs" />
    </button>

    <!-- today's total, broken down per task -->
    <div v-if="open" class="pop" data-test="today-pop" @click.stop>
      <div class="today-head">
        <span>{{ $t('top.workedToday') }}</span>
        <strong>{{ fmt.duration(todayTotalMs) }}</strong>
      </div>
      <ul v-if="todayByTask.length">
        <li v-for="t in todayByTask" :key="t.taskId" data-test="today-task">
          <span class="td-name">{{ t.title }}</span>
          <span class="td-time">{{ fmt.duration(t.ms) }}</span>
        </li>
      </ul>
      <p v-else class="td-empty muted">{{ $t('top.todayEmpty') }}</p>
    </div>
  </div>
</template>

<style scoped>
.today {
  position: relative;
  flex: 0 0 auto;
  display: flex;
  align-items: center;
  height: 100%;
}
/* Reads as status, not as a button: muted while nothing runs, the accent
   colour while a timer does. In the seven-segment style the clock carries no
   text of its own — segments painted in `currentColor` — so these colour rules
   are what light it up; --seg-height is what sizes it. */
.total {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  height: 30px;
  padding: 0 var(--space-2);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  cursor: pointer;
  transition:
    color 0.12s ease,
    background 0.12s ease;
  --seg-height: 15px;
}
.total:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.today.running .total {
  color: var(--primary);
}
.today.running .total:hover {
  color: var(--text);
}
.label {
  font-size: 0.76rem;
  letter-spacing: -0.02em;
  white-space: nowrap;
}
/* the number is the point; the words go first when the bar gets tight */
@media (max-width: 900px) {
  .label {
    display: none;
  }
}

/* the breakdown, anchored to the right edge like the other title-bar popups */
.pop {
  position: absolute;
  top: calc(100% + 2px);
  right: 0;
  z-index: 50;
  min-width: 240px;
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
.pop li {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  border-radius: 6px;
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
