<script setup lang="ts">
import { computed, onMounted, reactive } from 'vue'
import { Plus, RotateCcw } from '@lucide/vue'
import type { Task } from '@/domain/types'
import { ownedByThisDevice, useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { useClientsStore } from '@/stores/clients'
import { useSettingsStore } from '@/stores/settings'
import { useElapsed } from '@/composables/useElapsed'
import { useTaskTotal } from '@/composables/useTaskTotal'
import { useTimerControls } from '@/composables/useTimerControls'
import { useFormat } from '@/composables/useFormat'
import { elsewhereLabelKey } from '@/sync/assistant'
import LiveClock from '@/components/LiveClock.vue'
import StopIcon from '@/components/icons/StopIcon.vue'

const props = defineProps<{ task: Task }>()

const timer = useTimerStore()
const tasks = useTasksStore()
const projects = useProjectsStore()
const clients = useClientsStore()
const settings = useSettingsStore()
// reactive() so the nested computeds unwrap in the template, as in NowPlaying
const controls = reactive(useTimerControls())
const { taskTotalMs } = useTaskTotal()
const fmt = useFormat()

// one rAF "now" drives both clocks, exactly as the title-bar pill does
const { elapsedMs } = useElapsed(() => (timer.runningEntries.length ? 0 : null))
const now = computed(() => {
  void elapsedMs.value // depend on the rAF tick
  return Date.now()
})

const entry = computed(() => timer.runningEntries.find((e) => e.taskId === props.task.id) ?? null)
const running = computed(() => entry.value !== null)
// A claimed entry this device doesn't own: still shown and stoppable (Stop
// works from any device), but only the owner writes its duration — see
// `ownedByThisDevice` in the timer store. An unclaimed entry (ownerDeviceId
// null) isn't "elsewhere": nobody has claimed it yet.
const runsElsewhere = computed(() => {
  const e = entry.value
  return e !== null && e.ownerDeviceId !== null && !ownedByThisDevice(e)
})
// "Running on another device", or who started it when that was the AI assistant
const elsewhereKey = computed(() =>
  elsewhereLabelKey({ ownerDeviceId: entry.value?.ownerDeviceId ?? null }),
)
// credited, not wall-clock: parallel tracking divides time between entries
const sessionMs = computed(() => {
  const e = entry.value
  return e ? timer.liveCreditedFor(e.id, now.value) : 0
})
const totalMs = computed(() => taskTotalMs(props.task.id, now.value))

const project = computed(() => projects.lookup.get(props.task.projectId) ?? null)
const clientName = computed(() => {
  const id = project.value?.clientId
  return id ? (clients.lookup.get(id)?.name ?? null) : null
})
// "artist" line — the client half is dropped for a loose (client-less) project
const artist = computed(() => [clientName.value, project.value?.name].filter(Boolean).join(' · '))
const accent = computed(() => project.value?.color ?? 'var(--border)')

// ⊕ only means something while a different task is running — and never on a
// done task, which has to be reopened first
const canTrackAlongside = computed(() => controls.anyRunning && !running.value && !props.task.done)

// the page loads tasks/projects/clients but not totals, and Σ needs them
onMounted(() => void tasks.loadTotals())

// A done task can't be tracked straight away: the transport shows an explicit
// reopen button instead of ▶, so reopening is a deliberate, separate click
// rather than a side effect of starting the timer.
async function onReopen(): Promise<void> {
  await tasks.toggleDone(props.task.id, false)
  await tasks.loadAll() // refresh `lookup`, which is what feeds our `task` prop
}

async function onToggle(): Promise<void> {
  const e = entry.value
  if (e) {
    await timer.stop(e.id)
  } else {
    await timer.start(props.task.id, '') // switch: stops every other timer
  }
  await controls.refresh()
}

async function onAlongside(): Promise<void> {
  await timer.startAlongside(props.task.id, '')
  await controls.refresh()
}
</script>

<template>
  <div
    class="player card"
    :class="{ running, done: task.done }"
    :style="{ '--c': accent }"
    data-test="task-player"
  >
    <!-- done tasks get a reopen button in the transport slot; ▶ returns once open -->
    <button
      v-if="task.done"
      type="button"
      class="pp reopen"
      data-test="player-reopen"
      :title="$t('tasks.markNotDone')"
      :aria-label="$t('tasks.markNotDone')"
      @click="onReopen"
    >
      <RotateCcw :size="20" />
    </button>
    <button
      v-else
      type="button"
      class="pp"
      :class="{ stopping: running }"
      data-test="player-toggle"
      :style="running ? {} : { background: settings.indicatorColor }"
      :title="running ? $t('top.stopTimer') : $t('tasks.startTimer')"
      @click="onToggle"
    >
      <!-- the stop disc fills the button: the same stop as everywhere else -->
      <StopIcon v-if="running" :size="44" />
      <svg v-else class="glyph" viewBox="0 0 24 24" aria-hidden="true">
        <polygon
          points="9,6.5 17.5,12 9,17.5"
          stroke="currentColor"
          stroke-width="2.4"
          stroke-linejoin="round"
        />
      </svg>
    </button>

    <div class="meta">
      <span class="np-title" data-test="player-title">{{ task.title }}</span>
      <span class="np-artist" data-test="player-artist">{{ artist }}</span>
    </div>

    <div class="right">
      <button
        v-if="canTrackAlongside"
        type="button"
        class="alongside"
        data-test="player-alongside"
        :title="$t('task.trackAlongside')"
        @click="onAlongside"
      >
        <Plus :size="16" />
      </button>
      <span v-if="runsElsewhere" class="elsewhere" data-test="running-elsewhere">
        {{ $t(elsewhereKey) }}
      </span>
      <!-- only while there is a session to show: a stopped task's 0 says nothing
           the Σ total beside it does not -->
      <span
        v-if="sessionMs > 0"
        class="session"
        data-test="player-session"
        :title="$t('task.sessionHint')"
      >
        <LiveClock :ms="sessionMs" />
      </span>
      <span class="total" data-test="player-total" :title="$t('taskInfo.timeTracked')">
        <span class="sigma">Σ</span>{{ fmt.duration(totalMs) }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.player {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-3) var(--space-4);
  /* project-colored accent, the way TaskCard tints itself */
  border-left: 3px solid var(--c);
}
.pp {
  width: 44px;
  height: 44px;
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
.pp:hover {
  filter: brightness(1.12);
  transform: scale(1.05);
}
.pp.stopping {
  background: transparent;
}
.pp .glyph {
  width: 22px;
  height: 22px;
  fill: currentColor;
}
/* reopen reads as a secondary step, not as a start button: neutral, not accented */
.pp.reopen {
  border: 1px solid var(--border);
  background: var(--surface-hover);
  color: var(--text-muted);
}
.pp.reopen:hover {
  color: var(--text);
  filter: none;
}
.meta {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}
.np-title {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.np-artist {
  font-size: 0.8rem;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.right {
  flex: 0 0 auto;
  display: flex;
  /* centred in the player's height, which the 44px button sets */
  align-self: stretch;
  align-items: center;
  gap: var(--space-3);
}
.alongside {
  align-self: center;
  width: 28px;
  height: 28px;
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
.alongside:hover {
  background: var(--surface-hover);
  color: var(--text);
}
/* Quiet on purpose: this is context, not a warning. */
.elsewhere {
  font-size: 0.75rem;
  color: var(--text-muted);
  white-space: nowrap;
}
.session {
  display: inline-flex;
  align-items: center;
  font-family: var(--font);
  font-size: 1.05rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: var(--primary);
  --seg-height: 17px; /* the segment style is drawn, so it sizes by height, not font-size */
}
.total {
  display: inline-flex;
  align-items: baseline;
  gap: 3px;
  font-size: 0.95rem;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}
.total .sigma {
  opacity: 0.7;
  font-weight: 700;
}
/* stopped: dim the numbers, as the title-bar pill does */
.player:not(.running) .session {
  color: var(--text-muted);
}
/* completed sits back, exactly as a done card does in the task list */
.player.done {
  background: color-mix(in srgb, var(--surface) 70%, var(--bg));
}
.player.done .np-title {
  text-decoration: line-through;
  color: var(--text-muted);
}
</style>
