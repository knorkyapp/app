<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { X } from '@lucide/vue'
import type { Task, TimeEntry } from '@/domain/types'
import { getRepository } from '@/storage'
import { localDateKey } from '@/utils/contributions'
import TaskHistory from '@/components/TaskHistory.vue'
import DurationInput from '@/components/DurationInput.vue'
import { toWholeMinutes } from '@/utils/durationInput'
import { clockNow } from '@/utils/clock'
import { DialogTitle } from 'reka-ui'
import AppDialog from '@/components/ui/AppDialog.vue'
import { usePlanStore } from '@/stores/plan'
import BaseButton from '@/components/ui/BaseButton.vue'

// `showHistory`: false where the task's history is already on the page behind it.
const props = withDefaults(defineProps<{ task: Task; showHistory?: boolean }>(), {
  showHistory: true,
})
const emit = defineEmits<{ close: []; saved: [] }>()
const plan = usePlanStore()

const history = ref<TimeEntry[]>([])
// today's time as typed: whole minutes, or null while it is not a duration
const target = ref<number | null>(0)
const saving = ref(false)

// The dialog is opened to change today's time, so the cursor starts in that
// field. While the timer runs the field is shut, and the focus starts where
// Tab would.
const todayForm = ref<HTMLFormElement | null>(null)
function durationField(): HTMLInputElement | null {
  const field = todayForm.value?.querySelector('input')
  return field && !field.disabled ? field : null
}

function isToday(iso: string): boolean {
  return localDateKey(new Date(iso)) === localDateKey(new Date(clockNow()))
}

// today's *logged* (finished) entries for this task — what the override sets
const todayFinished = computed(() =>
  history.value.filter((e) => e.endTime !== null && isToday(e.startTime)),
)
// credited, as the task's history and its "Time tracked" count it
const todayFinishedMs = computed(() => todayFinished.value.reduce((s, e) => s + e.durationMs, 0))
// this task's timer is running — time can't be edited while it ticks
const running = computed(() => history.value.some((e) => e.endTime === null))
// The history, and with it whether the timer runs, comes in after opening: a
// field shut while it holds the cursor would drop the focus out of the
// dialog, so it moves to the close button.
const closeButton = ref<InstanceType<typeof BaseButton> | null>(null)
watch(running, (now) => {
  const field = todayForm.value?.querySelector('input')
  if (now && field && document.activeElement === field) closeButton.value?.focus()
})

const changed = computed(
  () => target.value !== null && target.value !== toWholeMinutes(todayFinishedMs.value),
)
const canApply = computed(() => changed.value && !running.value && !saving.value)

function syncInputs() {
  target.value = toWholeMinutes(todayFinishedMs.value)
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
  // checked before the delete: the server lets a delete through on a
  // read-only task but refuses the new entry, and the time would vanish
  if (!plan.allows(() => plan.guardTask(props.task.id))) return
  saving.value = true
  try {
    const repo = await getRepository()
    // replace today's logged entries with a single entry of the chosen duration
    for (const e of todayFinished.value) await repo.deleteEntry(e.id)

    const ms = target.value ?? 0
    if (ms > 0) {
      const now = clockNow()
      const today = new Date(now)
      const start = new Date(today.getFullYear(), today.getMonth(), today.getDate())
      const todayStartMs = start.getTime()
      const elapsed = now - todayStartMs
      // keep the entry within today; only spill into the future if target exceeds elapsed time
      const startMs = ms <= elapsed ? now - ms : todayStartMs
      const endMs = ms <= elapsed ? now : todayStartMs + ms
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
  <AppDialog
    max-width="460px"
    data-test="edit-time-modal"
    :initial-focus="durationField"
    @close="emit('close')"
  >
    <header class="head">
      <DialogTitle as="h2" class="title">{{ $t('editTime.title') }} — {{ task.title }}</DialogTitle>
      <BaseButton
        ref="closeButton"
        variant="plain"
        class="icon"
        :title="$t('common.close')"
        :aria-label="$t('common.close')"
        data-test="edit-time-close"
        @click="emit('close')"
      >
        <X :size="18" />
      </BaseButton>
    </header>

    <form ref="todayForm" class="today" @submit.prevent="apply">
      <div class="time-inputs">
        <DurationInput v-model="target" :label="$t('editTime.today')" :disabled="running" />
        <BaseButton
          variant="plain"
          type="submit"
          class="apply"
          data-test="edit-apply"
          :disabled="!canApply"
        >
          {{ $t('editTime.apply') }}
        </BaseButton>
      </div>
      <p v-if="running" class="muted hint" data-test="edit-running-hint">
        {{ $t('editTime.runningHint') }}
      </p>
      <p v-else class="muted hint">{{ $t('editTime.todayHint') }}</p>
    </form>

    <TaskHistory
      v-if="showHistory"
      :task-id="task.id"
      :entries="history"
      @changed="onHistoryChanged"
    />
  </AppDialog>
</template>

<style scoped>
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
.time-inputs {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
}
.apply {
  margin-left: auto;
  /* level with the field, below its label */
  margin-top: calc(0.78rem * 1.5 + var(--space-1));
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
