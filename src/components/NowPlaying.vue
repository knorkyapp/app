<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Plus, Square } from '@lucide/vue'
import { ownedByThisDevice, useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { useViewStore } from '@/stores/view'
import { useSettingsStore } from '@/stores/settings'
import { useElapsed } from '@/composables/useElapsed'
import { useMiddleEllipsis } from '@/composables/useMiddleEllipsis'
import { useTaskTotal } from '@/composables/useTaskTotal'
import { useTimerControls } from '@/composables/useTimerControls'
import { useFormat } from '@/composables/useFormat'
import LiveClock from '@/components/LiveClock.vue'

const emit = defineEmits<{ changed: [] }>()

const timer = useTimerStore()
const tasks = useTasksStore()
const { t } = useI18n()
const projects = useProjectsStore()
const view = useViewStore()
const settings = useSettingsStore()
const router = useRouter()
// reactive() so nested computeds (controls.anyRunning, controls.extraCount, ...)
// auto-unwrap in the template the same way a Pinia store's refs do — a plain
// object return would leave them as Ref instances when accessed via dot-path.
const controls = reactive(useTimerControls())
const { taskTotalMs } = useTaskTotal()
const fmt = useFormat()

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

function titleFor(taskId: string): string {
  return tasks.lookup.get(taskId)?.title ?? t('common.unnamedTask')
}

// A claimed entry this device does not own: shown and stoppable like any
// other, but its duration is only ever written by the owner (see
// `ownedByThisDevice` in the timer store), so the user needs to know editing
// it here would be a no-op. An unclaimed entry (`ownerDeviceId === null`) is
// not "elsewhere" — nobody has claimed it yet.
function runsElsewhere(e: (typeof timer.runningEntries)[number]): boolean {
  return e.ownerDeviceId !== null && !ownedByThisDevice(e)
}

// up to 5 recent tasks (running ones first), unique by task name, for the quick-switch popup
const recentTasks = computed(() => {
  const runningIds = timer.runningEntries.map((e) => e.taskId)
  const recentIds = [...tasks.lastWorked.entries()]
    .sort((a, b) => b[1].localeCompare(a[1]))
    .map(([id]) => id)
  const rows: { id: string; title: string; running: boolean; total: number }[] = []
  const seenTitles = new Set<string>()
  for (const id of [...runningIds, ...recentIds]) {
    if (rows.length >= 5) break
    const task = tasks.lookup.get(id)
    if (task === undefined) continue // task not resolvable
    const running = timer.isTaskRunning(id)
    if (task.done && !running) continue // hide completed tasks (but never a running one)
    const key = task.title.trim().toLowerCase()
    if (seenTitles.has(key)) continue // same task name already listed
    seenTitles.add(key)
    rows.push({ id, title: task.title, running, total: taskTotalMs(id, now.value) })
  }
  return rows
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

// play/stop a recent task in place (popup stays open, like the task list)
async function toggleRecentTask(taskId: string) {
  if (timer.isTaskRunning(taskId)) {
    const e = timer.runningEntries.find((x) => x.taskId === taskId)
    if (e) await timer.stop(e.id)
  } else {
    await timer.start(taskId, '')
  }
  emit('changed')
}
// start a recent task alongside the running one(s) — the list's "plus" affordance
async function trackAlongsideRecent(taskId: string) {
  await timer.startAlongside(taskId, '')
  emit('changed')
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

async function stopOne(id: string) {
  await timer.stop(id)
  if (!controls.anyRunning) open.value = false
  emit('changed')
}

async function stopEverything() {
  await controls.stopAll() // same path as the timer.stopAll command; it already refreshes
  open.value = false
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
         from ownership (stopAll is owner-only), so with only a foreign timer running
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

    <!-- recent-tasks quick-switch popup (opened from the name), laid out like the
         task list: play/stop transport · clickable name (navigates) · track-alongside plus · total -->
    <div v-if="recentOpen" class="pop recent-pop" @click.stop>
      <ul>
        <li v-for="rt in recentTasks" :key="rt.id" :class="{ 'is-running': rt.running }">
          <button
            class="pop-transport"
            :class="{ stop: rt.running }"
            data-test="recent-toggle"
            :title="rt.running ? $t('top.stopTimer') : $t('tasks.startTimer')"
            @click="toggleRecentTask(rt.id)"
          >
            <svg class="glyph" viewBox="0 0 24 24" aria-hidden="true">
              <rect v-if="rt.running" x="7" y="7" width="10" height="10" rx="2.5" />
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
            class="pop-name"
            data-test="recent-name"
            :title="$t('top.openTask')"
            @click="openTask(rt.id)"
          >
            {{ rt.title }}
          </button>
          <button
            class="pop-alongside"
            data-test="recent-alongside"
            :style="!controls.anyRunning || rt.running ? { visibility: 'hidden' } : {}"
            :tabindex="!controls.anyRunning || rt.running ? -1 : undefined"
            :title="$t('task.trackAlongside')"
            @click="trackAlongsideRecent(rt.id)"
          >
            <Plus :size="14" />
          </button>
          <span class="pop-total" data-test="recent-total" :title="$t('tasks.totalTracked')">
            <span class="sigma">Σ</span>{{ fmt.duration(rt.total) }}
          </span>
        </li>
      </ul>
    </div>

    <!-- running-timers list popup (opened from the +N badge) -->
    <div v-if="open" class="pop running-pop" @click.stop>
      <!-- the clocks below are credited at 1/N (see speedFor), which is surprising
           unless it's said out loud -->
      <p v-if="timer.runningEntries.length > 1" class="pop-hint" data-test="split-hint">
        {{ $t('top.splitHint') }}
      </p>
      <ul>
        <li v-for="e in timer.runningEntries" :key="e.id">
          <button class="pop-name" @click="goTo(e.taskId)">{{ titleFor(e.taskId) }}</button>
          <span v-if="runsElsewhere(e)" class="elsewhere" data-test="running-elsewhere">
            {{ $t('timer.runningElsewhere') }}
          </span>
          <span class="pop-clock"><LiveClock :ms="timer.liveCreditedFor(e.id, now)" /></span>
          <!-- Stop works from any device on purpose (see timer store's stop());
               only writing the duration is owner-only, so no edit control lives here. -->
          <button class="pop-stop" :title="$t('top.stopTimer')" @click="stopOne(e.id)">
            <Square :size="13" />
          </button>
        </li>
      </ul>
      <!-- `stopAll` is owner-only by design (starting or pausing here must not end
           a timer on the user's other machine), so with nothing of ours running it
           would be a silent no-op. The per-row stop buttons above still stop a
           foreign timer, which is a deliberate press on that entry. -->
      <button
        v-if="controls.anyOwnedRunning"
        class="stop-all"
        data-test="stop-all"
        @click="stopEverything"
      >
        {{ $t('top.stopAll') }}
      </button>
    </div>
  </div>
  <span v-else class="no-timer muted" data-tauri-drag-region>{{ $t('top.noTimer') }}</span>
</template>

<style scoped>
.player {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  position: relative;
  flex: 0 0 auto;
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
  flex: 0 0 auto;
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
.pop {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  left: auto;
  z-index: 50;
  min-width: 240px;
  padding: var(--space-2);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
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
}
.pop-name {
  flex: 1 1 auto;
  text-align: left;
  border: none;
  background: transparent;
  color: var(--text);
  font: inherit;
  cursor: pointer;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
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
.pop-stop {
  flex: 0 0 auto;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--danger);
  cursor: pointer;
  transition: background 0.12s ease;
}
.pop-stop:hover {
  background: color-mix(in srgb, var(--danger) 14%, transparent);
}
.pop-stop :deep(svg) {
  fill: currentColor;
}
/* The two task-list popups — recent-tasks (from the name) and the running set
   (from the +N badge) — are anchored to the pill's LEFT edge. The pill is a
   shrink-to-fit, left-aligned flex item, so it grows/shrinks rightwards as the
   task name changes (and animates while doing so): its right edge moves, its
   left edge never does. Anchoring right would make them jump with every name
   change. The width is pinned for the same reason: shrink-to-fit would size them
   to the longest task title inside, so they'd resize as the list changes. Long
   titles ellipsis within the fixed box instead (the name column is
   minmax(0, 1fr) below, and .pop-name already truncates). */
.recent-pop,
.running-pop {
  left: 0;
  right: auto;
  width: 400px;
}
.recent-pop .pop-name:hover {
  color: var(--primary);
}
/* play/stop transport, mirroring the task list */
.pop-transport {
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.pop-transport:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.pop-transport.stop {
  color: var(--danger);
}
.pop-transport .glyph {
  width: 16px;
  height: 16px;
  fill: currentColor;
}
/* track-alongside plus, mirroring the task list */
.pop-alongside {
  flex: 0 0 auto;
  width: 24px;
  height: 24px;
  padding: 0;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.pop-alongside:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.recent-pop li {
  border-radius: 6px;
}
/* Every row shares ONE set of columns (transport · name · plus · total), so the
   plus button and the Σ total sit in fixed columns instead of drifting sideways
   with each row's title and duration length. Subgrid keeps the <li> a real box,
   so row padding, hover and the is-running fill still work; without it the rows
   fall back to the flex layout above. */
@supports (grid-template-columns: subgrid) {
  .recent-pop ul {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto;
    column-gap: var(--space-2);
  }
  .recent-pop li {
    display: grid;
    grid-column: 1 / -1;
    grid-template-columns: subgrid;
  }
  .recent-pop .pop-total {
    justify-content: flex-end;
  }
}
.recent-pop li:hover {
  background: var(--surface-hover);
}
/* the running task (listed first) stands out */
.recent-pop li.is-running {
  background: var(--primary-soft);
}
.pop-total {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: baseline;
  gap: 3px;
  font-variant-numeric: tabular-nums;
  font-size: 0.78rem;
  color: var(--text-muted);
}
.pop-total .sigma {
  opacity: 0.7;
  font-weight: 700;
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
.no-timer {
  font-size: 0.85rem;
}
</style>
