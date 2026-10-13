<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { X } from '@lucide/vue'
import type { Task, TimeEntry } from '@/domain/types'
import { getRepository } from '@/storage'
import { localDateKey } from '@/utils/contributions'
import TaskHistory from '@/components/TaskHistory.vue'

const props = defineProps<{ task: Task }>()
const emit = defineEmits<{ close: []; saved: [] }>()

const history = ref<TimeEntry[]>([])
const hours = ref(0)
const minutes = ref(0)
const saving = ref(false)

function isToday(iso: string): boolean {
  return localDateKey(new Date(iso)) === localDateKey(new Date())
}

// today's *logged* (finished) entries for this task — what the override sets
const todayFinished = computed(() =>
  history.value.filter((e) => e.endTime !== null && isToday(e.startTime)),
)
const todayFinishedMs = computed(() =>
  todayFinished.value.reduce(
    (s, e) => s + (Date.parse(e.endTime as string) - Date.parse(e.startTime)),
    0,
  ),
)
// this task's timer is running — time can't be edited while it ticks
const running = computed(() => history.value.some((e) => e.endTime === null))

const targetMs = computed(
  () => (Math.max(0, hours.value) * 60 + Math.max(0, minutes.value)) * 60_000,
)
const changed = computed(() => targetMs.value !== todayFinishedMs.value)
const canApply = computed(() => changed.value && !running.value && !saving.value)

function syncInputs() {
  const total = Math.round(todayFinishedMs.value / 60_000)
  hours.value = Math.floor(total / 60)
  minutes.value = total % 60
}

async function load(taskId: string) {
  const repo = await getRepository()
  history.value = await repo.listEntriesByTask(taskId)
  syncInputs()
}

watch(
  () => props.task.id,
  (id) => void load(id),
  { immediate: true },
)

// A row of the history was retimed in place: reload it, and tell the host so
// the totals behind it refresh like they do after Apply.
async function onHistoryChanged() {
  await load(props.task.id)
  emit('saved')
}

async function apply() {
  if (!canApply.value) return
  saving.value = true
  try {
    const repo = await getRepository()
    // replace today's logged entries with a single entry of the chosen duration
    for (const e of todayFinished.value) await repo.deleteEntry(e.id)

    const target = targetMs.value
    if (target > 0) {
      const now = Date.now()
      const start = new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate())
      const todayStartMs = start.getTime()
      const elapsed = now - todayStartMs
      // keep the entry within today; only spill into the future if target exceeds elapsed time
      const startMs = target <= elapsed ? now - target : todayStartMs
      const endMs = target <= elapsed ? now : todayStartMs + target
      await repo.createEntry({
        taskId: props.task.id,
        startTime: new Date(startMs).toISOString(),
        endTime: new Date(endMs).toISOString(),
        note: '',
      })
    }
    await load(props.task.id)
    emit('saved')
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <div class="overlay" @click.self="emit('close')">
    <div class="dialog card stack" role="dialog" aria-modal="true" data-test="edit-time-modal">
      <header class="head">
        <h2 class="title">{{ $t('editTime.title') }} — {{ task.title }}</h2>
        <button
          class="icon"
          :title="$t('common.close')"
          data-test="edit-time-close"
          @click="emit('close')"
        >
          <X :size="18" />
        </button>
      </header>

      <div class="today">
        <span class="lbl">{{ $t('editTime.today') }}</span>
        <div class="time-inputs">
          <label class="num">
            <input
              v-model.number="hours"
              data-test="edit-hours"
              type="number"
              min="0"
              step="1"
              :disabled="running"
              @keyup.enter="apply"
            />
            <span class="unit">{{ $t('editTime.hours') }}</span>
          </label>
          <label class="num">
            <input
              v-model.number="minutes"
              data-test="edit-minutes"
              type="number"
              min="0"
              max="59"
              step="1"
              :disabled="running"
              @keyup.enter="apply"
            />
            <span class="unit">{{ $t('editTime.minutes') }}</span>
          </label>
          <button class="apply" data-test="edit-apply" :disabled="!canApply" @click="apply">
            {{ $t('editTime.apply') }}
          </button>
        </div>
        <p v-if="running" class="muted hint" data-test="edit-running-hint">
          {{ $t('editTime.runningHint') }}
        </p>
        <p v-else class="muted hint">{{ $t('editTime.todayHint') }}</p>
      </div>

      <TaskHistory :task-id="task.id" :entries="history" @changed="onHistoryChanged" />
    </div>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(20, 28, 44, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 50;
}
.dialog {
  max-width: 460px;
  width: calc(100% - var(--space-8));
  max-height: calc(100vh - var(--space-8));
  overflow-y: auto;
}
.head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.title {
  flex: 1 1 auto;
  min-width: 0;
  margin: 0;
  word-break: break-word;
}
.icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border-radius: 50%;
  border: 1px solid transparent;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.icon:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.today {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.lbl {
  font-size: 0.85rem;
  color: var(--text-muted);
}
.time-inputs {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.num {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
}
.num input {
  width: 4.5rem;
}
.num input:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.unit {
  color: var(--text-muted);
}
.apply {
  margin-left: auto;
}
.apply:disabled {
  opacity: 0.5;
  cursor: default;
}
.hint {
  margin: 0;
  font-size: 0.8rem;
}
</style>
