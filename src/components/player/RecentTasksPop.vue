<script setup lang="ts">
import { computed } from 'vue'
import { Plus } from '@lucide/vue'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useTaskTotal } from '@/composables/useTaskTotal'
import { useFormat } from '@/composables/useFormat'
import { useOfferedTask } from '@/composables/useOfferedTask'
import StopIcon from '@/components/icons/StopIcon.vue'

// The recent-tasks quick switch under the top-bar player, laid out like the
// task list: play/stop transport · name (opens the task) · track-alongside
// plus · total.
const props = defineProps<{ now: number }>()
const emit = defineEmits<{ changed: []; open: [taskId: string] }>()

const timer = useTimerStore()
const tasks = useTasksStore()
const offered = useOfferedTask()
const { taskTotalMs } = useTaskTotal()
const fmt = useFormat()
const anyRunning = computed(() => timer.runningEntries.length > 0)

// up to 5 recent tasks (running ones first), unique by task name
const rows = computed(() => {
  const runningIds = timer.runningEntries.map((e) => e.taskId)
  const recentIds = [...tasks.lastWorked.entries()]
    .sort((a, b) => b[1].localeCompare(a[1]))
    .map(([id]) => id)
  const out: { id: string; title: string; running: boolean; total: number }[] = []
  const seenTitles = new Set<string>()
  for (const id of [...runningIds, ...recentIds]) {
    if (out.length >= 5) break
    const task = tasks.lookup.get(id)
    if (task === undefined) continue // task not resolvable
    const running = timer.isTaskRunning(id)
    // hide done tasks and archived clients' and projects' (never a running one)
    if (!running && !offered(id)) continue
    const key = task.title.trim().toLowerCase()
    if (seenTitles.has(key)) continue // same task name already listed
    seenTitles.add(key)
    out.push({ id, title: task.title, running, total: taskTotalMs(id, props.now) })
  }
  return out
})

// play/stop a recent task in place (the popup stays open, like the task list)
async function toggle(taskId: string) {
  if (timer.isTaskRunning(taskId)) {
    const e = timer.runningEntries.find((x) => x.taskId === taskId)
    if (e) await timer.stop(e.id)
  } else {
    await timer.start(taskId, '')
  }
  emit('changed')
}

async function trackAlongside(taskId: string) {
  await timer.startAlongside(taskId, '')
  emit('changed')
}
</script>

<template>
  <div class="pop recent-pop" @click.stop>
    <ul>
      <li v-for="rt in rows" :key="rt.id" :class="{ 'is-running': rt.running }">
        <button
          class="pop-btn"
          data-test="recent-toggle"
          :title="rt.running ? $t('top.stopTimer') : $t('tasks.startTimer')"
          @click="toggle(rt.id)"
        >
          <StopIcon v-if="rt.running" :size="18" />
          <svg v-else class="play" viewBox="0 0 24 24" aria-hidden="true">
            <polygon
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
          @click="emit('open', rt.id)"
        >
          {{ rt.title }}
        </button>
        <button
          class="pop-btn"
          data-test="recent-alongside"
          :style="!anyRunning || rt.running ? { visibility: 'hidden' } : {}"
          :tabindex="!anyRunning || rt.running ? -1 : undefined"
          :title="$t('task.trackAlongside')"
          @click="trackAlongside(rt.id)"
        >
          <Plus :size="14" />
        </button>
        <span class="pop-total" data-test="recent-total" :title="$t('tasks.totalTracked')">
          <span class="sigma">Σ</span>{{ fmt.duration(rt.total) }}
        </span>
      </li>
    </ul>
  </div>
</template>

<style scoped src="./pop.css"></style>
<style scoped>
.recent-pop li {
  border-radius: 6px;
}
.recent-pop li:hover {
  background: var(--surface-hover);
}
/* the running task (listed first) stands out */
.recent-pop li.is-running {
  background: var(--primary-soft);
}
.recent-pop .pop-name:hover {
  color: var(--primary);
}
.play {
  width: 16px;
  height: 16px;
  fill: currentColor;
}
/* Every row shares ONE set of columns (transport · name · plus · total), so the
   plus button and the Σ total sit in fixed columns instead of drifting sideways
   with each row's title and duration length. Subgrid keeps the <li> a real box,
   so row padding, hover and the is-running fill still work; without it the rows
   fall back to the flex layout. */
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
  .pop-total {
    justify-content: flex-end;
  }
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
</style>
