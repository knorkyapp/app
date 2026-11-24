<script setup lang="ts">
import AppTooltip from '@/components/ui/AppTooltip.vue'
import { computed, nextTick, reactive, ref, watch } from 'vue'
import { ChevronLeft } from '@lucide/vue'
import { useTasksStore } from '@/stores/tasks'
import { useTimerControls } from '@/composables/useTimerControls'
import { useAnimatedWidth } from '@/composables/useAnimatedWidth'
import { useSwipe } from '@/composables/useSwipe'
import { useBackCloses } from '@/composables/useBackCloses'
import { useScrollFold } from '@/composables/useScrollFold'
import RunningSheet from '@/components/player/RunningSheet.vue'
import RunningDots from '@/components/player/RunningDots.vue'
import BreakButton from '@/components/BreakButton.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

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

// Scrolling the page folds the bar down to its play button, at the right
// with an expand arrow before it, at the pace of the scroll (useScrollFold).
// Scrolling back to the top unfolds it, at that scroll's pace; so does a tap
// on the arrow. The sheet's own list scrolling does not count.
const fold = useScrollFold((el) => !!el.closest('[data-test="running-sheet"]'))

// The name and the cup slide out and back in: CSS cannot transition to an
// intrinsic width, so this measures it and animates between fixed widths.
const rest = ref<HTMLElement | null>(null)
watch(fold.folded, async (folded) => {
  const node = rest.value
  if (!node) return
  const ms = fold.durationMs.value
  if (folded) {
    node.style.width = `${node.getBoundingClientRect().width}px` // still unfolded here
    await nextTick()
    node.getBoundingClientRect() // commit the start width before transitioning
    node.style.width = '0px'
    return
  }
  await nextTick()
  node.style.width = ''
  const to = node.getBoundingClientRect().width
  node.style.width = '0px'
  node.getBoundingClientRect()
  node.style.width = `${to}px`
  const release = () => {
    if (!fold.folded.value) node.style.width = ''
  }
  node.addEventListener('transitionend', release, { once: true })
  setTimeout(release, ms + 50) // in case transitionend never fires
})
</script>

<template>
  <!-- The bar clips its own content while its width animates; the dots sit
       half outside its edge, so they hang off this unclipped frame instead. -->
  <div
    v-if="title"
    ref="frame"
    class="floating-player"
    :class="{ running: controls.anyRunning, folded: fold.folded.value }"
    data-test="floating-player"
    :style="{
      '--lift': `${swipe.offset.value.y}px`,
      '--fold-ms': `${fold.durationMs.value}ms`,
    }"
  >
    <div ref="root" class="bar">
      <AppTooltip :label="$t('top.expandPlayer')">
        <BaseButton
          variant="plain"
          class="expand"
          data-test="floating-player-expand"
          :aria-label="$t('top.expandPlayer')"
          :tabindex="fold.folded.value ? undefined : -1"
          :aria-hidden="fold.folded.value ? undefined : 'true'"
          @click="fold.unfold()"
        >
          <ChevronLeft :size="20" aria-hidden="true" />
        </BaseButton>
      </AppTooltip>
      <AppTooltip :label="$t(label)">
        <BaseButton
          variant="plain"
          class="toggle"
          data-test="floating-player-toggle"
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
        </BaseButton>
      </AppTooltip>
      <!-- folded away while the page scrolls; inert so it is not tabbed into -->
      <div ref="rest" class="rest" :inert="fold.folded.value || undefined">
        <BaseButton
          variant="plain"
          class="name"
          data-test="floating-player-name"
          :title="title"
          aria-haspopup="dialog"
          @click="sheetOpen = true"
        >
          {{ title }}
        </BaseButton>
        <!-- the title bar's coffee cup, which floats here with the player -->
        <BreakButton />
      </div>
    </div>
    <RunningDots :count="controls.extraCount" :paused="!controls.anyRunning" />
  </div>
  <RunningSheet :open="sheetOpen" @close="sheetOpen = false" />
</template>

<style scoped>
/* Floats over the content, centred above the status bar, like a dock; folded,
   it moves to the right edge. Every fold transition runs for --fold-ms, set
   by the pace of the scroll that folded it. */
.floating-player {
  --fold-ease: cubic-bezier(0.4, 0, 0.2, 1);
  touch-action: none; /* a vertical swipe here is ours, not the page's scroll */
  position: fixed;
  left: 50%;
  bottom: calc(26px + var(--gutter) + var(--space-3));
  z-index: 45; /* above the page; under a phone's side panel (46) and the sidebar panel (59) */
  translate: -50% 0;
  /* --lift follows a swipe up a little, as a hint the sheet is coming */
  transform: translateY(var(--lift, 0px));
  transition:
    transform 0.12s ease,
    left var(--fold-ms) var(--fold-ease),
    translate var(--fold-ms) var(--fold-ease);
  width: max-content;
}
.floating-player.folded {
  left: calc(100% - var(--space-4));
  translate: -100% 0;
}
.bar {
  display: flex;
  align-items: center;
  width: max-content;
  min-width: 50vw;
  max-width: calc(100vw - 2 * var(--space-4));
  padding: var(--space-1) var(--space-3) var(--space-1) var(--space-1);
  transition:
    min-width var(--fold-ms) var(--fold-ease),
    padding var(--fold-ms) var(--fold-ease);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 999px;
  overflow: hidden; /* the name must not spill out while the width animates */
  box-shadow: 0 6px 24px rgba(20, 30, 50, 0.18);
}
.folded .bar {
  min-width: 0;
  padding: var(--space-1);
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
  color: var(--on-success);
  cursor: pointer;
}
.running .toggle {
  background: var(--primary);
}
/* the expand arrow: no width until the bar folds */
.expand {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 0;
  height: 40px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-muted);
  opacity: 0;
  overflow: hidden;
  cursor: pointer;
  transition:
    width var(--fold-ms) var(--fold-ease),
    opacity var(--fold-ms) var(--fold-ease);
}
.folded .expand {
  width: 32px;
  opacity: 1;
}
/* the name and the cup; FloatingPlayer's script animates the width */
.rest {
  flex: 1 1 auto;
  min-width: 0;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding-left: var(--space-2);
  overflow: hidden;
  transition:
    width var(--fold-ms) var(--fold-ease),
    padding var(--fold-ms) var(--fold-ease),
    opacity var(--fold-ms) var(--fold-ease);
}
.folded .rest {
  flex: none;
  padding-left: 0;
  opacity: 0;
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
