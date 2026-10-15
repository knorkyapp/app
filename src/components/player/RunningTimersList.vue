<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import type { TimeEntry } from '@/domain/types'
import { ownedByThisDevice, useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useTimerControls } from '@/composables/useTimerControls'
import { elsewhereLabelKey } from '@/sync/assistant'
import LiveClock from '@/components/LiveClock.vue'
import StopIcon from '@/components/icons/StopIcon.vue'

// The upper half of the player's popup: each running timer with its clock
// and a stop, then Stop all when there is more than one. The recent tasks
// are the lower half (RecentTasksList).
defineProps<{ now: number }>()
const emit = defineEmits<{ changed: []; open: [taskId: string]; close: [] }>()

const timer = useTimerStore()
const tasks = useTasksStore()
const { t } = useI18n()
const controls = useTimerControls()

function titleFor(taskId: string): string {
  return tasks.lookup.get(taskId)?.title ?? t('common.unnamedTask')
}

// A claimed entry this device does not own: shown and stoppable like any
// other, but its duration is only ever written by the owner (see
// `ownedByThisDevice` in the timer store), so the user needs to know editing
// it here would be a no-op. An unclaimed entry (`ownerDeviceId === null`) is
// not "elsewhere" — nobody has claimed it yet.
function runsElsewhere(e: TimeEntry): boolean {
  return e.ownerDeviceId !== null && !ownedByThisDevice(e)
}

// the popup stays open: the stopped task moves down to the recent ones
async function stopOne(id: string) {
  await timer.stop(id)
  emit('changed')
}

async function stopEverything() {
  await controls.stopAll() // same path as the timer.stopAll command; it already refreshes
  emit('close')
}
</script>

<template>
  <div class="running-list">
    <!-- the clocks below are credited at 1/N (see speedFor), which is surprising
         unless it's said out loud -->
    <p v-if="timer.runningEntries.length > 1" class="pop-hint" data-test="split-hint">
      {{ $t('top.splitHint') }}
    </p>
    <ul>
      <li v-for="e in timer.runningEntries" :key="e.id">
        <button class="pop-name" @click="emit('open', e.taskId)">{{ titleFor(e.taskId) }}</button>
        <span v-if="runsElsewhere(e)" class="elsewhere" data-test="running-elsewhere">
          {{ $t(elsewhereLabelKey(e)) }}
        </span>
        <span class="pop-clock"><LiveClock :ms="timer.liveCreditedFor(e.id, now)" /></span>
        <!-- Stop works from any device on purpose (see timer store's stop());
             only writing the duration is owner-only, so no edit control lives here. -->
        <button
          class="pop-btn"
          data-test="running-stop"
          :title="$t('top.stopTimer')"
          :aria-label="$t('top.stopTimer')"
          @click="stopOne(e.id)"
        >
          <StopIcon :size="18" />
        </button>
      </li>
    </ul>
    <button
      v-if="timer.runningEntries.length > 1"
      class="stop-all"
      data-test="stop-all"
      @click="stopEverything"
    >
      {{ $t('top.stopAll') }}
    </button>
  </div>
</template>

<style scoped src="./pop.css"></style>
<style scoped>
/* Quiet on purpose: this is context, not a warning. */
.elsewhere {
  flex: 0 0 auto;
  font-size: 0.75rem;
  color: var(--text-muted);
  white-space: nowrap;
}
.pop-clock {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  font-variant-numeric: tabular-nums;
  color: var(--primary);
  font-weight: 700;
  --seg-height: 12px; /* the segment style is drawn, so it sizes by height, not font-size */
}
/* caption above the running list, in the style of the today popup's head */
.pop-hint {
  margin: 0 0 var(--space-1);
  padding: 0 var(--space-2) var(--space-2);
  border-bottom: 1px solid var(--border);
  font-size: 0.72rem;
  line-height: 1.35;
  color: var(--text-muted);
}
.stop-all {
  width: 100%;
  margin-top: var(--space-2);
  padding: var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: transparent;
  color: var(--text);
  cursor: pointer;
}
.stop-all:hover {
  background: var(--surface-hover);
}
</style>
