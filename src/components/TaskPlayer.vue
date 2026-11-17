<script setup lang="ts">
import AppTooltip from '@/components/ui/AppTooltip.vue'
import { computed, onMounted, reactive } from 'vue'
import { Plus, RotateCcw } from '@lucide/vue'
import type { Task } from '@/domain/types'
import { runsElsewhere, useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { useClientsStore } from '@/stores/clients'
import { useElapsed } from '@/composables/useElapsed'
import { useTaskTotal } from '@/composables/useTaskTotal'
import { useTimerControls } from '@/composables/useTimerControls'
import { useFormat } from '@/composables/useFormat'
import ElsewhereMark from '@/components/player/ElsewhereMark.vue'
import LiveClock from '@/components/LiveClock.vue'
import TaskTodoLane from '@/components/task/TaskTodoLane.vue'
import TaskTransportLane from '@/components/task/TaskTransportLane.vue'
import TaskTitleEdit from '@/components/task/TaskTitleEdit.vue'
import { tracksTime } from '@/domain/taskTypes'
import { clockNow } from '@/utils/clock'
import BaseButton from '@/components/ui/BaseButton.vue'

const props = defineProps<{ task: Task }>()

const timer = useTimerStore()
const tasks = useTasksStore()
const projects = useProjectsStore()
const clients = useClientsStore()
// reactive() so the nested computeds unwrap in the template, as in NowPlaying
const controls = reactive(useTimerControls())
const { taskTotalMs } = useTaskTotal()
const fmt = useFormat()

// one rAF "now" drives both clocks, exactly as the title-bar pill does
const { elapsedMs } = useElapsed(() => (timer.runningEntries.length ? 0 : null))
const now = computed(() => {
  void elapsedMs.value // depend on the rAF tick
  return clockNow()
})

// a to-do holds no time: no transport, no plus, no clocks
const timed = computed(() => tracksTime(props.task.taskType))
const entry = computed(() => timer.runningEntries.find((e) => e.taskId === props.task.id) ?? null)
const running = computed(() => entry.value !== null)
// claimed by another device: still shown and stoppable (see `runsElsewhere`)
const elsewhere = computed(() => entry.value !== null && runsElsewhere(entry.value))
// "Running on another device", or who started it when that was the AI assistant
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
const canTrackAlongside = computed(
  () => timed.value && controls.anyRunning && !running.value && !props.task.done,
)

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
    <!-- The transport lane a task card leads with, so the same control looks
         the same in both places; the round button is NowPlaying's alone. A
         done task gets a reopen lane in its slot; ▶ returns once it is open. -->
    <AppTooltip v-if="task.done" :label="$t('tasks.markNotDone')">
      <BaseButton
        variant="plain"
        class="lane reopen"
        data-test="player-reopen"
        :aria-label="$t('tasks.markNotDone')"
        @click="onReopen"
      >
        <RotateCcw :size="18" />
      </BaseButton>
    </AppTooltip>
    <TaskTransportLane
      v-else-if="timed"
      :running="running"
      :title="task.title"
      data-test="player-toggle"
      @start="onToggle"
      @stop="onToggle"
    />
    <TaskTodoLane v-else />

    <div class="meta">
      <!-- the task page's one name: renamed here, not repeated in the details -->
      <TaskTitleEdit :task="task" test-id="player-title" class="np-title" />
      <span class="np-artist" data-test="player-artist">{{ artist }}</span>
    </div>

    <div class="right">
      <AppTooltip v-if="canTrackAlongside" :label="$t('task.trackAlongside')">
        <BaseButton
          variant="plain"
          class="alongside"
          data-test="player-alongside"
          :aria-label="$t('task.trackAlongside')"
          @click="onAlongside"
        >
          <Plus :size="16" />
        </BaseButton>
      </AppTooltip>
      <ElsewhereMark v-if="elsewhere && entry" :entry="entry" />
      <!-- only while there is a session to show: a stopped task's 0 says nothing
           the Σ total beside it does not -->
      <span
        v-if="timed && sessionMs > 0"
        class="session"
        data-test="player-session"
        :title="$t('task.sessionHint')"
      >
        <LiveClock :ms="sessionMs" />
      </span>
      <span v-if="timed" class="total" data-test="player-total" :title="$t('taskInfo.timeTracked')">
        <span class="sigma">Σ</span>{{ fmt.duration(totalMs) }}
      </span>
    </div>
  </div>
</template>

<style scoped src="./task/lane.css"></style>
<style scoped>
.player {
  --lane-w: 52px;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  /* the lane runs the full height and the left edge, as on a task card */
  min-height: 68px;
  padding: 0 var(--space-4) 0 0;
  overflow: hidden;
  /* project-colored accent, the way TaskCard tints itself */
  border-left: 3px solid var(--c);
}
/* the reopen lane: neutral, a secondary step rather than a start */
.reopen {
  color: var(--text-muted);
}
.reopen::after {
  right: 0;
}
.reopen:hover {
  background: var(--surface-hover);
  color: var(--text);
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
  /* a tight box, pulled back so the text lines up with the artist line */
  --title-pad: 1px 4px;
  margin: -2px -5px;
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
  font-size: 1.2rem;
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
.player.done .np-title :deep(.title-text) {
  text-decoration: line-through;
  color: var(--text-muted);
}
</style>
