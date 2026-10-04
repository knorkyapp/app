<script setup lang="ts">
import { computed, reactive } from 'vue'
import { useTimerStore, ownedByThisDevice } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useTimerControls } from '@/composables/useTimerControls'
import { useElapsed } from '@/composables/useElapsed'
import { useGoToTask } from '@/composables/useGoToTask'
import LiveClock from '@/components/LiveClock.vue'

// The phone's timer: a bar floating at the foot of the screen, with the
// play/stop button and the task it acts on — the same task and the same action
// as the title bar's player on a wide screen (useTimerControls).
const timer = useTimerStore()
const tasks = useTasksStore()
const controls = reactive(useTimerControls())
const goToTask = useGoToTask()

const title = computed(() =>
  controls.displayId ? (tasks.lookup.get(controls.displayId)?.title ?? null) : null,
)

// This device's running entry for the shown task, for the clock.
const entry = computed(() =>
  timer.runningEntries.find((e) => ownedByThisDevice(e) && e.taskId === controls.displayId),
)
const { elapsedMs } = useElapsed(() => (entry.value ? 0 : null))
const sessionMs = computed(() => {
  void elapsedMs.value // tick
  return entry.value ? timer.liveCreditedFor(entry.value.id, Date.now()) : 0
})
</script>

<template>
  <div
    v-if="title"
    class="floating-player"
    :class="{ running: controls.anyOwnedRunning }"
    data-test="floating-player"
  >
    <button
      type="button"
      class="toggle"
      data-test="floating-player-toggle"
      :title="controls.anyOwnedRunning ? $t('top.stopTimer') : $t('tasks.startTimer')"
      :aria-label="controls.anyOwnedRunning ? $t('top.stopTimer') : $t('tasks.startTimer')"
      @click="controls.toggle()"
    >
      <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
        <rect v-if="controls.anyOwnedRunning" x="7" y="7" width="10" height="10" rx="2.5" />
        <polygon
          v-else
          points="9,6.5 17.5,12 9,17.5"
          stroke="currentColor"
          stroke-width="2.4"
          stroke-linejoin="round"
        />
      </svg>
    </button>
    <button
      type="button"
      class="name"
      data-test="floating-player-name"
      :title="title"
      @click="controls.displayId && goToTask(controls.displayId)"
    >
      {{ title }}
    </button>
    <span v-if="controls.extraCount > 0" class="extra" data-test="floating-player-extra"
      >+{{ controls.extraCount }}</span
    >
    <span v-if="entry" class="clock"><LiveClock :ms="sessionMs" /></span>
  </div>
</template>

<style scoped>
/* Floats over the content, centred above the status bar, like a dock. */
.floating-player {
  position: fixed;
  left: 50%;
  bottom: calc(26px + var(--gutter) + var(--space-3));
  z-index: 45; /* above a side panel (40), under the sidebar panel (59) */
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: max-content;
  max-width: calc(100vw - 2 * var(--space-4));
  padding: var(--space-1) var(--space-3) var(--space-1) var(--space-1);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 999px;
  box-shadow: 0 6px 24px rgba(20, 30, 50, 0.18);
}
.floating-player.running {
  border-color: color-mix(in srgb, var(--primary) 45%, var(--border));
}
.toggle {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: var(--success);
  color: #fff;
  cursor: pointer;
}
.running .toggle {
  background: var(--primary);
}
.glyph {
  width: 18px;
  height: 18px;
  fill: currentColor;
}
.name {
  min-width: 0;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text);
  font: inherit;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  cursor: pointer;
}
.extra {
  flex: none;
  padding: 0 var(--space-1);
  border-radius: var(--radius-sm);
  background: var(--primary-soft);
  color: var(--primary);
  font-size: 0.75rem;
  font-weight: 600;
}
.clock {
  flex: none;
  color: var(--primary);
  font-variant-numeric: tabular-nums;
}
</style>
