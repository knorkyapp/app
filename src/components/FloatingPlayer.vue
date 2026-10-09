<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useTasksStore } from '@/stores/tasks'
import { useTimerControls } from '@/composables/useTimerControls'
import { useGoToTask } from '@/composables/useGoToTask'
import { useAnimatedWidth } from '@/composables/useAnimatedWidth'
import { useVerticalSwipe } from '@/composables/useVerticalSwipe'
import { useBackCloses } from '@/composables/useBackCloses'
import RunningSheet from '@/components/player/RunningSheet.vue'

// The phone's timer: a bar floating at the foot of the screen, with the
// play/pause button and the task it acts on — the same task and the same action
// as the title bar's player on a wide screen (useTimerControls). Pause, not
// stop: the bar keeps the task, so the same button plainly resumes it (see
// "Pause or stop" in AGENTS.md).
const tasks = useTasksStore()
const controls = reactive(useTimerControls())
const goToTask = useGoToTask()

const title = computed(() =>
  controls.displayId ? (tasks.lookup.get(controls.displayId)?.title ?? null) : null,
)

// A new task (or +N) changes the bar's width: grow and shrink smoothly.
const root = ref<HTMLElement | null>(null)
useAnimatedWidth(root, () => [title.value, controls.extraCount])

const label = computed(() => (controls.anyOwnedRunning ? 'top.pauseTimer' : 'tasks.startTimer'))

// Swipe the bar up (or tap +N) for the sheet of running timers; Back closes it.
const sheetOpen = ref(false)
const swipe = useVerticalSwipe('up', () => (sheetOpen.value = true))
useBackCloses(
  () => (sheetOpen.value = false),
  () => sheetOpen.value,
)
</script>

<template>
  <div
    v-if="title"
    ref="root"
    class="floating-player"
    :class="{ running: controls.anyOwnedRunning }"
    data-test="floating-player"
    :style="{ '--lift': `${swipe.offset.value}px` }"
    v-on="swipe.handlers"
    @click.capture="swipe.onClickCapture"
  >
    <button
      type="button"
      class="toggle"
      data-test="floating-player-toggle"
      :title="$t(label)"
      :aria-label="$t(label)"
      @click="controls.toggle()"
    >
      <svg
        v-if="controls.anyOwnedRunning"
        class="glyph"
        viewBox="0 0 24 24"
        aria-hidden="true"
        data-test="floating-player-pause"
      >
        <rect x="7" y="6.5" width="3.6" height="11" rx="1.4" />
        <rect x="13.4" y="6.5" width="3.6" height="11" rx="1.4" />
      </svg>
      <svg v-else class="glyph" viewBox="0 0 24 24" aria-hidden="true">
        <polygon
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
    <button
      v-if="controls.extraCount > 0"
      type="button"
      class="extra"
      data-test="floating-player-extra"
      :title="$t('top.showRunning')"
      :aria-label="$t('top.showRunning')"
      @click="sheetOpen = true"
    >
      +{{ controls.extraCount }}
    </button>
  </div>
  <RunningSheet :open="sheetOpen" @close="sheetOpen = false" />
</template>

<style scoped>
/* Floats over the content, centred above the status bar, like a dock. */
.floating-player {
  position: fixed;
  left: 50%;
  bottom: calc(26px + var(--gutter) + var(--space-3));
  z-index: 45; /* above a side panel (40), under the sidebar panel (59) */
  /* --lift follows a swipe up a little, as a hint the sheet is coming */
  transform: translate(-50%, var(--lift, 0px));
  transition: transform 0.12s ease;
  touch-action: none; /* a vertical swipe here is ours, not the page's scroll */
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: max-content;
  max-width: calc(100vw - 2 * var(--space-4));
  padding: var(--space-1) var(--space-3) var(--space-1) var(--space-1);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 999px;
  overflow: hidden; /* the name must not spill out while the width animates */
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
  min-height: 32px;
  padding: 0 var(--space-2);
  border: none;
  font-family: inherit;
  cursor: pointer;
  border-radius: var(--radius-sm);
  background: var(--primary-soft);
  color: var(--primary);
  font-size: 0.75rem;
  font-weight: 600;
}
</style>
