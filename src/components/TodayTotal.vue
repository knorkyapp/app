<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useTodayTotal } from '@/composables/useTodayTotal'
import { useGoToTask } from '@/composables/useGoToTask'
import LiveClock from '@/components/LiveClock.vue'
import TodayBreakdown, { type TodayRow } from '@/components/TodayBreakdown.vue'
import TaskDrawer from '@/components/TaskDrawer.vue'

// The day's total in the title bar: "Work today" and a live clock, with the
// per-task breakdown behind a click. Lives beside the search icon rather than
// in the player pill, so it is there before the first timer of the day too.
/** The time alone, without its words: where the bar has no room for them. */
defineProps<{ compact?: boolean }>()

const timer = useTimerStore()
const tasks = useTasksStore()
const { todayTotalMs, todayByTask } = useTodayTotal()
const goToTask = useGoToTask()

const open = ref(false)
const root = ref<HTMLElement | null>(null)
const drawerTaskId = ref<string | null>(null)
const drawerTask = computed(() =>
  drawerTaskId.value ? (tasks.lookup.get(drawerTaskId.value) ?? null) : null,
)

async function toggle() {
  if (open.value) {
    open.value = false
    return
  }
  await tasks.loadTotals() // refresh today's per-task totals
  open.value = true
}

// An open task opens in the side panel, over whatever page is showing; a done
// one is no longer in the open list, so the Tasks screen shows it in its
// project's Done section, scrolled to and flashing.
function pick(row: TodayRow) {
  open.value = false
  if (row.done) goToTask(row.taskId)
  else drawerTaskId.value = row.taskId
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
      <span v-if="!compact" class="label" data-test="today-label">{{ $t('top.workToday') }}</span>
      <LiveClock :ms="todayTotalMs" />
    </button>

    <TodayBreakdown v-if="open" :total-ms="todayTotalMs" :rows="todayByTask" @pick="pick" />

    <!-- in <body>: the title bar must not clip or stack the side panel -->
    <Teleport to="body">
      <TaskDrawer v-if="drawerTask" :task="drawerTask" @close="drawerTaskId = null" />
    </Teleport>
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
/* One pill holds the words and the clock. It reads as status, not as a
   button: muted while nothing runs, the accent colour while a timer does. In
   the seven-segment style the clock carries no text of its own — segments
   painted in `currentColor` — so these colour rules are what light it up;
   --seg-height is what sizes it. */
.total {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  height: 30px;
  padding: 0 var(--space-3);
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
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
</style>
