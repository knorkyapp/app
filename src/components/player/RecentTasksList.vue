<script setup lang="ts">
import { computed } from 'vue'
import { Plus } from '@lucide/vue'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useTaskTotal } from '@/composables/useTaskTotal'
import { useFormat } from '@/composables/useFormat'
import { useOfferedTask } from '@/composables/useOfferedTask'
import BaseButton from '@/components/ui/BaseButton.vue'

// The lower half of the player's popup: recent tasks not running now, laid
// out like the task list — play · name (opens the task) · track-alongside
// plus · total. The running ones are the upper half (RunningTimersList).

const props = defineProps<{ now: number }>()
const emit = defineEmits<{ changed: []; open: [taskId: string] }>()

const timer = useTimerStore()
const tasks = useTasksStore()
const offered = useOfferedTask()
const { taskTotalMs } = useTaskTotal()
const fmt = useFormat()
const anyRunning = computed(() => timer.runningEntries.length > 0)

// up to 5 recent tasks, unique by task name; a running task is listed above
const rows = computed(() => {
  const recentIds = [...tasks.lastWorked.entries()]
    .sort((a, b) => b[1].localeCompare(a[1]))
    .map(([id]) => id)
  const out: { id: string; title: string; total: number }[] = []
  const seenTitles = new Set<string>(
    timer.runningEntries.map((e) => (tasks.lookup.get(e.taskId)?.title ?? '').trim().toLowerCase()),
  )
  for (const id of recentIds) {
    if (out.length >= 5) break
    const task = tasks.lookup.get(id)
    if (task === undefined) continue // task not resolvable
    // running: listed above; done, or an archived client's or project's: not offered
    if (timer.isTaskRunning(id) || !offered(id)) continue
    const key = task.title.trim().toLowerCase()
    if (seenTitles.has(key)) continue // same task name already listed
    seenTitles.add(key)
    out.push({ id, title: task.title, total: taskTotalMs(id, props.now) })
  }
  return out
})

// start a recent task in place (the popup stays open, like the task list)
async function play(taskId: string) {
  await timer.start(taskId, '')
  emit('changed')
}

async function trackAlongside(taskId: string) {
  await timer.startAlongside(taskId, '')
  emit('changed')
}
</script>

<template>
  <ul v-if="rows.length" class="recent-list">
    <li v-for="rt in rows" :key="rt.id">
      <BaseButton
        variant="plain"
        class="pop-btn"
        data-test="recent-toggle"
        :title="$t('tasks.startTimer')"
        :aria-label="$t('tasks.startTimerFor', { title: rt.title })"
        @click="play(rt.id)"
      >
        <svg class="play" viewBox="0 0 24 24" aria-hidden="true">
          <polygon
            points="9,6.5 17.5,12 9,17.5"
            stroke="currentColor"
            stroke-width="2.4"
            stroke-linejoin="round"
          />
        </svg>
      </BaseButton>
      <BaseButton
        variant="plain"
        class="pop-name"
        data-test="recent-name"
        :title="$t('top.openTask')"
        @click="emit('open', rt.id)"
      >
        {{ rt.title }}
      </BaseButton>
      <BaseButton
        variant="plain"
        class="pop-btn"
        data-test="recent-alongside"
        :style="!anyRunning ? { visibility: 'hidden' } : {}"
        :tabindex="!anyRunning ? -1 : undefined"
        :title="$t('task.trackAlongside')"
        @click="trackAlongside(rt.id)"
      >
        <Plus :size="14" />
      </BaseButton>
      <span class="pop-total" data-test="recent-total" :title="$t('tasks.totalTracked')">
        <span class="sigma">Σ</span>{{ fmt.duration(rt.total) }}
      </span>
    </li>
  </ul>
</template>

<style scoped src="./pop.css"></style>
<style scoped>
.recent-list li {
  border-radius: 6px;
}
.recent-list li:hover {
  background: var(--surface-hover);
}
.recent-list .pop-name:hover {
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
   so row padding and hover still work; without it the rows
   fall back to the flex layout. */
@supports (grid-template-columns: subgrid) {
  .pop .recent-list {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto auto;
    column-gap: var(--space-2);
  }
  .recent-list li {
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
