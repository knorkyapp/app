<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { PopoverRoot, PopoverTrigger } from 'reka-ui'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useTodayTotal } from '@/composables/useTodayTotal'
import {
  useTodayByClient,
  type TodayRow,
  type TodayWorkspaceSection,
} from '@/composables/useTodayByClient'
import { useGoToTask } from '@/composables/useGoToTask'
import { useLoadedOpen } from '@/composables/useLoadedOpen'
import LiveClock from '@/components/LiveClock.vue'
import TodayBreakdown from '@/components/TodayBreakdown.vue'
import TaskDrawer from '@/components/TaskDrawer.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// The day's total in the title bar: "Work today" and a live clock, with the
// breakdown per client and task behind a click. Lives beside the search icon rather than
// in the player pill, so it is there before the first timer of the day too.
/** The time alone, without its words: where the bar has no room for them. */
defineProps<{ compact?: boolean }>()

const timer = useTimerStore()
const tasks = useTasksStore()
const { todayByTask, now } = useTodayTotal()
const { sections, countedMs, refresh } = useTodayByClient(todayByTask, now)
const goToTask = useGoToTask()

// today's per-task totals, and the month the goal shares are measured on,
// before it opens; only the latest click counts
const { open, setOpen } = useLoadedOpen(() => Promise.all([tasks.loadTotals(), refresh()]))
// The clock ticks every frame while a timer runs. Only an open popup rebuilds the
// breakdown each time; a closing one keeps showing what it had.
const shownSections = computed<TodayWorkspaceSection[]>((last) =>
  open.value ? sections.value : (last ?? []),
)
const drawerTaskId = ref<string | null>(null)
const drawerTask = computed(() =>
  drawerTaskId.value ? (tasks.lookup.get(drawerTaskId.value) ?? null) : null,
)

// The popup (Reka Popover) closes itself on Escape and on a press outside it.

// A timer that stops while the popup is open leaves the running set for the
// month's finished entries, which were read before it finished.
watch(
  () => timer.runningEntries.map((e) => e.id).join(),
  () => {
    if (open.value) void refresh()
  },
)

// An open task opens in the side panel, over whatever page is showing; a done
// one is no longer in the open list, so the Tasks screen shows it in its
// project's Done section, scrolled to and flashing.
function pick(row: TodayRow) {
  void setOpen(false)
  if (row.done) goToTask(row.taskId)
  else drawerTaskId.value = row.taskId
}
</script>

<template>
  <div class="today" :class="{ running: timer.runningEntries.length > 0, open }">
    <PopoverRoot :open="open" @update:open="setOpen">
      <PopoverTrigger as-child>
        <BaseButton variant="plain" class="total" data-test="today-total" :title="$t('top.today')">
          <span v-if="!compact" class="label" data-test="today-label">
            {{ $t('top.workToday') }}
          </span>
          <LiveClock :ms="countedMs" />
        </BaseButton>
      </PopoverTrigger>
      <TodayBreakdown :total-ms="countedMs" :sections="shownSections" @pick="pick" />
    </PopoverRoot>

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
  /* room for the pill's shadow beside its neighbours */
  padding: 0 var(--space-1);
}
/* One pill holds the words and the clock. It reads as status, not as a
   button: muted while nothing runs, the accent colour while a timer does. In
   the seven-segment style the clock carries no text of its own — segments
   painted in `currentColor` — so these colour rules are what light it up;
   --seg-height is what sizes it.
   Slightly raised, lit from above: a lighter top edge and a soft shadow
   below, both mixed from the theme's own surface so every theme keeps its
   colours. Pressed in while its popup is open. */
.total {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  height: 30px;
  padding: 0 calc(var(--space-3) + 2px);
  border: 1px solid var(--border);
  border-radius: 999px;
  background: linear-gradient(
    to bottom,
    color-mix(in srgb, var(--surface), white 7%),
    color-mix(in srgb, var(--surface), black 4%)
  );
  box-shadow:
    inset 0 1px 0 color-mix(in srgb, white 14%, transparent),
    0 1px 2px color-mix(in srgb, black 22%, transparent),
    0 2px 6px color-mix(in srgb, black 10%, transparent);
  color: var(--text-muted);
  font: inherit;
  cursor: pointer;
  transition:
    color 0.12s ease,
    background 0.12s ease,
    box-shadow 0.12s ease;
  --seg-height: 15px;
}
.total:hover {
  background: linear-gradient(
    to bottom,
    color-mix(in srgb, var(--surface-hover), white 7%),
    color-mix(in srgb, var(--surface-hover), black 4%)
  );
  color: var(--text);
}
.today.open .total,
.total:active {
  background: color-mix(in srgb, var(--surface), black 5%);
  box-shadow: inset 0 1px 3px color-mix(in srgb, black 28%, transparent);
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
