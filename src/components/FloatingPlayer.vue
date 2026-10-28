<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useTasksStore } from '@/stores/tasks'
import { useTimerControls } from '@/composables/useTimerControls'
import { useAnimatedWidth } from '@/composables/useAnimatedWidth'
import { useSwipe } from '@/composables/useSwipe'
import { useBackCloses } from '@/composables/useBackCloses'
import RunningSheet from '@/components/player/RunningSheet.vue'
import RunningDots from '@/components/player/RunningDots.vue'
import BreakButton from '@/components/BreakButton.vue'

// The phone's timer: a bar floating at the foot of the screen, with the
// play/pause button and the task it acts on — the same task and the same action
// as the title bar's player on a wide screen (useTimerControls). Pause, not
// stop: the bar keeps the task, so the same button plainly resumes it (see
// "Pause or stop" in AGENTS.md).
const tasks = useTasksStore()
const controls = reactive(useTimerControls())

const title = computed(() =>
  controls.displayId ? (tasks.lookup.get(controls.displayId)?.title ?? null) : null,
)

// A new task changes the bar's width: grow and shrink smoothly.
const root = ref<HTMLElement | null>(null)
useAnimatedWidth(root, () => title.value)

// one dot per task alongside the shown one; hollow while the group is paused

const label = computed(() => (controls.anyRunning ? 'top.pauseTimer' : 'tasks.startTimer'))

// Swipe the bar up (or tap the name) for the sheet of running timers; Back
// closes it.
const sheetOpen = ref(false)
const frame = ref<HTMLElement | null>(null)
const swipe = useSwipe(frame, { up: () => (sheetOpen.value = true) })
useBackCloses(
  () => (sheetOpen.value = false),
  () => sheetOpen.value,
)
</script>

<template>
  <!-- The bar clips its own content while its width animates; the dots sit
       half outside its edge, so they hang off this unclipped frame instead. -->
  <div
    v-if="title"
    ref="frame"
    class="floating-player"
    :class="{ running: controls.anyRunning }"
    data-test="floating-player"
    :style="{ '--lift': `${swipe.offset.value.y}px` }"
  >
    <div ref="root" class="bar">
      <button
        type="button"
        class="toggle"
        data-test="floating-player-toggle"
        :title="$t(label)"
        :aria-label="$t(label)"
        @click="controls.toggle()"
      >
        <svg
          v-if="controls.anyRunning"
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
        aria-haspopup="dialog"
        @click="sheetOpen = true"
      >
        {{ title }}
      </button>
      <!-- the title bar's coffee cup, which floats here with the player -->
      <BreakButton />
    </div>
    <RunningDots :count="controls.extraCount" :paused="!controls.anyRunning" />
  </div>
  <RunningSheet :open="sheetOpen" @close="sheetOpen = false" />
</template>

<style scoped>
/* Floats over the content, centred above the status bar, like a dock. */
.floating-player {
  touch-action: none; /* a vertical swipe here is ours, not the page's scroll */
  position: fixed;
  left: 50%;
  bottom: calc(26px + var(--gutter) + var(--space-3));
  z-index: 45; /* above a side panel (40), under the sidebar panel (59) */
  /* --lift follows a swipe up a little, as a hint the sheet is coming */
  transform: translate(-50%, var(--lift, 0px));
  transition: transform 0.12s ease;
  width: max-content;
}
.bar {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: max-content;
  min-width: 50vw;
  max-width: calc(100vw - 2 * var(--space-4));
  padding: var(--space-1) var(--space-3) var(--space-1) var(--space-1);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 999px;
  overflow: hidden; /* the name must not spill out while the width animates */
  box-shadow: 0 6px 24px rgba(20, 30, 50, 0.18);
}
.running .bar {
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
  flex: 1 1 auto;
  min-width: 0;
  text-align: left;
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
</style>
