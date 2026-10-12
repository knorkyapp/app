<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { useViewStore } from '@/stores/view'
import { useSettingsStore } from '@/stores/settings'
import { useElapsed } from '@/composables/useElapsed'
import { useMiddleEllipsis } from '@/composables/useMiddleEllipsis'
import { useTimerControls } from '@/composables/useTimerControls'
import RecentTasksPop from '@/components/player/RecentTasksPop.vue'
import RunningTimersPop from '@/components/player/RunningTimersPop.vue'

const emit = defineEmits<{ changed: [] }>()

const timer = useTimerStore()
const tasks = useTasksStore()
const projects = useProjectsStore()
const view = useViewStore()
const settings = useSettingsStore()
const router = useRouter()
// reactive() so nested computeds (controls.anyRunning, controls.extraCount, ...)
// auto-unwrap in the template the same way a Pinia store's refs do — a plain
// object return would leave them as Ref instances when accessed via dot-path.
const controls = reactive(useTimerControls())

// a single rAF "now" drives all live divided clocks
const { elapsedMs } = useElapsed(() => (timer.runningEntries.length ? 0 : null))
const now = computed(() => {
  void elapsedMs.value // depend on the rAF tick
  return Date.now()
})

// always the shown (first-started) task's name; the +N badge conveys the rest of
// the parallel group, so the first task stays visible instead of "N tasks".
const primaryTitle = computed(() =>
  controls.displayId ? (tasks.lookup.get(controls.displayId)?.title ?? null) : null,
)
const open = ref(false)
const recentOpen = ref(false)
const root = ref<HTMLElement | null>(null)

// middle-ellipsis the task name so both the start and end stay visible
const nameEl = ref<HTMLElement | null>(null)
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

// close any popover when clicking anywhere outside the player
function onDocClick(e: MouseEvent) {
  if (root.value && !root.value.contains(e.target as Node)) {
    recentOpen.value = false
    open.value = false
  }
}
onMounted(() => document.addEventListener('click', onDocClick))
onUnmounted(() => {
  document.removeEventListener('click', onDocClick)
  window.clearTimeout(widthClearTimer)
})

async function toggleRecent() {
  if (recentOpen.value) {
    recentOpen.value = false
    return
  }
  open.value = false // close the running-count popover if it was open
  await tasks.loadTotals() // refresh "recent" ordering
  recentOpen.value = true
}

function goTo(taskId: string) {
  const t = tasks.lookup.get(taskId)
  if (!t) return
  const p = projects.lookup.get(t.projectId) ?? projects.items.find((x) => x.id === t.projectId)
  if (p?.clientId) view.selectClient(p.clientId)
  view.selectProject(t.projectId)
  view.highlightTask(taskId) // flag the task to highlight on the Tasks screen
  router.push('/')
}

function openTask(taskId: string) {
  recentOpen.value = false
  goTo(taskId)
}

async function togglePrimary() {
  await controls.toggle() // toggle() already refreshes totals
}
</script>

<template>
  <div
    v-if="primaryTitle"
    ref="root"
    class="player"
    :class="{ running: controls.anyOwnedRunning }"
    data-tauri-drag-region
  >
    <!-- Ownership, not `anyRunning`, throughout this transport: `toggle()` decides
         from ownership (stopAll spares other devices), so with only a foreign timer running
         a click starts a new timer here. The button must show Play and say so, not
         the Pause bars and "Pause timer". -->
    <button
      class="pp"
      data-test="toggle-timer"
      :style="{ background: settings.indicatorColor }"
      :disabled="!controls.anyOwnedRunning && !controls.startId"
      :title="controls.anyOwnedRunning ? $t('top.pauseTimer') : $t('top.startLast')"
      @click="togglePrimary"
    >
      <!-- Pause, not stop: this toggle preserves the running set (see timer.stopAll),
           so one Play brings the whole group back. The per-task transports below end
           their task and drop it from that set, so they keep the stop square. -->
      <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
        <template v-if="controls.anyOwnedRunning">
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
    </button>

    <button
      ref="nameEl"
      class="name"
      data-test="active-task"
      :title="primaryTitle"
      @click="toggleRecent"
    >
      {{ displayName }}
    </button>

    <div class="right">
      <button
        v-if="controls.extraCount > 0"
        class="count"
        :class="{ paused: !controls.anyRunning }"
        data-test="running-count"
        :title="
          controls.anyRunning
            ? $t('top.running', { n: timer.runningEntries.length })
            : $t('top.willResume', { n: controls.extraCount })
        "
        @click="controls.anyRunning && (open = !open)"
      >
        +{{ controls.extraCount }}
      </button>
    </div>

    <RecentTasksPop v-if="recentOpen" :now="now" @changed="emit('changed')" @open="openTask" />
    <RunningTimersPop
      v-if="open"
      :now="now"
      @changed="emit('changed')"
      @open="goTo"
      @close="open = false"
    />
  </div>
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
.right {
  flex: none;
  margin-left: auto; /* push the +N badge to the far right, space after the name */
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
/* stopped/paused: dim the name so it reads differently from running */
.player:not(.running) .name {
  color: var(--text-muted);
}
/* A round badge with the count inside. Sized rather than padded: a fixed 20px box
   centred with flex takes the text's own line box out of the vertical equation,
   which would otherwise sit a padded pill off-centre. min-width (not width)
   keeps it a true circle for "+2" and lets it relax into a pill at "+10". */
.count {
  flex: 0 0 auto;
  min-width: 20px;
  height: 20px;
  /* Optical, not geometric, centring: flex centres the text's *line box*, which
     reserves descender space below the baseline that "+N" never uses — so the
     glyphs land ~1px high. The extra top padding pushes them back down. (Global
     box-sizing is border-box, so this eats into the 20px rather than growing it.) */
  padding: 2px 3px 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 999px;
  cursor: pointer;
  /* Solid, not --primary-soft: that token is a 14% tint of --surface, and this
     badge sits on the pill's --surface-hover fill, where the tint is invisible. */
  background: var(--primary);
  color: var(--on-primary);
  font-size: 0.68rem;
  font-weight: 700;
  line-height: 1;
  letter-spacing: 0; /* the pill's -0.04em tracking would pull "+N" off-centre */
}
.count.paused {
  cursor: default;
  /* not --surface-hover: that is the pill's own fill, so the badge would vanish */
  background: var(--border);
  color: var(--text-muted);
}
.no-timer {
  font-size: 0.85rem;
}
</style>
