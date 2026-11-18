<script setup lang="ts">
import AppTooltip from '@/components/ui/AppTooltip.vue'
import { computed, nextTick, onUnmounted, reactive, ref, watch } from 'vue'
import { PopoverAnchor, PopoverRoot, PopoverTrigger } from 'reka-ui'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useSettingsStore } from '@/stores/settings'
import { useShortcut } from '@/composables/useShortcut'
import { useElapsed } from '@/composables/useElapsed'
import { useMiddleEllipsis } from '@/composables/useMiddleEllipsis'
import { useTimerControls } from '@/composables/useTimerControls'
import { useGoToTask } from '@/composables/useGoToTask'
import { useLoadedOpen } from '@/composables/useLoadedOpen'
import PlayerPop from '@/components/player/PlayerPop.vue'
import RunningDots from '@/components/player/RunningDots.vue'
import { clockNow } from '@/utils/clock'
import BaseButton from '@/components/ui/BaseButton.vue'

const emit = defineEmits<{ changed: [] }>()

const timer = useTimerStore()
const tasks = useTasksStore()
const settings = useSettingsStore()
const goTo = useGoToTask()
// reactive() so nested computeds (controls.anyRunning, controls.extraCount, ...)
// auto-unwrap in the template the same way a Pinia store's refs do — a plain
// object return would leave them as Ref instances when accessed via dot-path.
const controls = reactive(useTimerControls())
const toggleShortcut = useShortcut('timer.toggle')

// a single rAF "now" drives all live divided clocks
const { elapsedMs } = useElapsed(() => (timer.runningEntries.length ? 0 : null))
const now = computed(() => {
  void elapsedMs.value // depend on the rAF tick
  return clockNow()
})

// always the shown (first-started) task's name; the dots on the pill's edge
// convey the rest of the parallel group, so the first task stays visible
// instead of "N tasks".

const primaryTitle = computed(() =>
  controls.displayId ? (tasks.lookup.get(controls.displayId)?.title ?? null) : null,
)
// one dot per task alongside the shown one; hollow while the group is paused
// opens once "recent" ordering is fresh; only the latest click counts
const { open: popOpen, setOpen: setPop } = useLoadedOpen(() => tasks.loadTotals())
const root = ref<HTMLElement | null>(null)

// middle-ellipsis the task name so both the start and end stay visible
const nameBtn = ref<InstanceType<typeof BaseButton> | null>(null)
const nameEl = computed(() => nameBtn.value?.el ?? null)
const displayName = useMiddleEllipsis(
  nameEl,
  computed(() => primaryTitle.value ?? ''),
)

// The pill grows/shrinks as the shown task name changes. CSS can't transition a
// content-driven `auto` width, so FLIP it: capture the old width, let the name
// update, then animate old→new width (respecting reduced-motion).
let widthClearTimer: number | undefined
watch(displayName, () => {
  const el = root.value
  if (!el) return
  if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  const startW = el.offsetWidth // pre-update (watcher runs before DOM flush)
  void nextTick(() => {
    el.style.transition = 'none'
    el.style.width = '' // back to auto to read the new natural width
    const endW = el.offsetWidth
    if (endW === startW) {
      el.style.transition = ''
      return
    }
    el.style.width = `${startW}px`
    void el.offsetWidth // reflow so the start width sticks before transitioning
    el.style.transition = 'width 0.22s ease'
    el.style.width = `${endW}px`
    window.clearTimeout(widthClearTimer)
    widthClearTimer = window.setTimeout(() => {
      el.style.transition = ''
      el.style.width = '' // release back to auto once settled
    }, 260)
  })
})

onUnmounted(() => window.clearTimeout(widthClearTimer))

// The popup (Reka Popover) closes itself on Escape and on a press outside it.

function openTask(taskId: string) {
  void setPop(false)
  goTo(taskId)
}

async function togglePrimary() {
  await controls.toggle() // toggle() already refreshes totals
}
</script>

<template>
  <!-- the popup hangs from the pill's left edge (see pop.css), the name opens it -->
  <PopoverRoot v-if="primaryTitle" :open="popOpen" @update:open="setPop">
    <PopoverAnchor as-child>
      <div
        ref="root"
        class="player"
        :class="{ running: controls.anyRunning }"
        data-tauri-drag-region
      >
        <AppTooltip
          :label="controls.anyRunning ? $t('top.pauseTimer') : $t('top.startLast')"
          :shortcut="toggleShortcut.text.value"
        >
          <BaseButton
            variant="plain"
            class="pp"
            data-test="toggle-timer"
            :style="{ background: settings.indicatorColor }"
            :disabled="!controls.anyRunning && !controls.startId"
            :aria-label="controls.anyRunning ? $t('top.pauseTimer') : $t('top.startLast')"
            :aria-keyshortcuts="toggleShortcut.aria.value"
            @click="togglePrimary"
          >
            <!-- Pause, not stop: this toggle preserves the running set (see timer.stopAll),
           so one Play brings the whole group back. The per-task transports below end
           their task and drop it from that set, so they keep the stop square. -->
            <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
              <template v-if="controls.anyRunning">
                <rect x="8" y="6.5" width="3.2" height="11" rx="1.4" />
                <rect x="12.8" y="6.5" width="3.2" height="11" rx="1.4" />
              </template>
              <polygon
                v-else
                points="9,6.5 17.5,12 9,17.5"
                stroke="currentColor"
                stroke-width="2.4"
                stroke-linejoin="round"
              />
            </svg>
          </BaseButton>
        </AppTooltip>

        <PopoverTrigger as-child>
          <BaseButton
            ref="nameBtn"
            variant="plain"
            class="name"
            data-test="active-task"
            :title="primaryTitle"
          >
            {{ displayName }}
          </BaseButton>
        </PopoverTrigger>

        <RunningDots :count="controls.extraCount" :paused="!controls.anyRunning" />
      </div>
    </PopoverAnchor>

    <PlayerPop
      :now="now"
      :pill="root"
      @changed="emit('changed')"
      @open="openTask"
      @close="setPop(false)"
    />
  </PopoverRoot>
  <span v-else class="no-timer muted" data-tauri-drag-region>{{ $t('top.noTimer') }}</span>
</template>

<style scoped>
.player {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  position: relative;
  /* gives way to a narrow bar down to 200px, the name shortening; below that
     the title bar floats it instead (see useTitleBarPlayerBox) */
  flex: 0 1 auto;
  min-width: 200px;
  height: 42px;
  padding: 0 var(--space-4) 0 4px;
  /* subtle pill fill so the whole widget reads as one unit against the bar */
  background: var(--surface-hover);
  border-radius: 999px;
  letter-spacing: -0.04em;
}
.pp {
  width: 34px;
  height: 34px;
  flex: 0 0 auto;
  padding: 0;
  border: none;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: #fff;
  cursor: pointer;
  transition:
    transform 0.15s ease,
    filter 0.15s ease;
}
.pp:hover:not(:disabled) {
  filter: brightness(1.12);
  transform: scale(1.05);
}
.pp:disabled {
  cursor: default;
  filter: grayscale(1) opacity(0.6);
}
.pp .glyph {
  width: 18px;
  height: 18px;
  fill: currentColor;
}
.name {
  flex: 0 1 auto;
  min-width: 0;
  max-width: 380px;
  padding: 0;
  margin-right: var(--space-2);
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  font-weight: 400;
  font-size: 0.76rem;
  letter-spacing: -0.055em;
  line-height: 1.1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-align: left;
  cursor: pointer;
  transition: color 0.12s ease;
}
.name:hover {
  color: var(--primary);
}
/* stopped/paused: dim the name so it reads differently from running */
.player:not(.running) .name {
  color: var(--text-muted);
}
.no-timer {
  font-size: 0.85rem;
}
</style>
