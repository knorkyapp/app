<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Plus, X } from '@lucide/vue'
import { DialogTitle } from 'reka-ui'
import { getRepository } from '@/storage'
import { tracksTime } from '@/domain/taskTypes'
import { useSettingsStore } from '@/stores/settings'
import { useTasksStore } from '@/stores/tasks'
import { useToastsStore } from '@/stores/toasts'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useCreateTask, type NewTaskPayload } from '@/composables/useCreateTask'
import { useFormat } from '@/composables/useFormat'
import { manualEntryRangeAt, readWholeNumber } from '@/utils/manualEntry'
import HourMinuteFields from '@/components/HourMinuteFields.vue'
import TaskPickerModal from '@/components/report/TaskPickerModal.vue'
import TaskModal from '@/components/TaskModal.vue'
import AppDialog from '@/components/ui/AppDialog.vue'
import { usePlanStore } from '@/stores/plan'

// Time worked without the timer, added from a day in the calendar: the task
// (picked, or made here), when it started and how long it took, each typed as
// hours and minutes.
const props = defineProps<{
  dayKey: string
  startMinutes: number
  /** how long, when a span was dragged out in the calendar */
  durationMs?: number
  /** the client the calendar shows, where a new task goes by default */
  presetClientId?: string | null
}>()
const emit = defineEmits<{ added: []; close: [] }>()

const { t } = useI18n()
const settings = useSettingsStore()
const tasks = useTasksStore()
const toasts = useToastsStore()
const plan = usePlanStore()
const fmt = useFormat()
const clients = useClientsStore()
const projects = useProjectsStore()
const workspaces = useWorkspacesStore()
const { createTask } = useCreateTask()

const form = ref<HTMLFormElement | null>(null)
// the cursor starts in how long it took, the field that is nearly always typed
const firstFocus = () =>
  form.value?.querySelector<HTMLElement>('[data-test="add-day-time-duration-hours"]')
const taskId = ref<string | null>(null)
const picking = ref(false)
const creatingTask = ref(false)
const startHour = ref<number | string>(Math.floor(props.startMinutes / 60))
const startMinute = ref<number | string>(props.startMinutes % 60)
const draggedMinutes = props.durationMs ? Math.round(props.durationMs / 60_000) : null
const hours = ref<number | string>(draggedMinutes === null ? '' : Math.floor(draggedMinutes / 60))
const minutes = ref<number | string>(draggedMinutes === null ? '' : draggedMinutes % 60)
const saving = ref(false)

const task = computed(() => (taskId.value ? (tasks.lookup.get(taskId.value) ?? null) : null))

const dayLabel = computed(() =>
  new Intl.DateTimeFormat(settings.locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'long',
  }).format(new Date(props.dayKey + 'T00:00')),
)

// minutes past midnight, or null while a field is not a number it can hold
const start = computed(() => {
  const h = readWholeNumber(startHour.value, 23)
  const m = readWholeNumber(startMinute.value, 59)
  return h === null || m === null ? null : h * 60 + m
})
// how long, in ms; 0 while nothing is typed, null while a field is wrong
const typedDurationMs = computed(() => {
  const h = readWholeNumber(hours.value, 24)
  const m = readWholeNumber(minutes.value, 59)
  return h === null || m === null ? null : (h * 60 + m) * 60_000
})
const range = computed(() =>
  start.value === null || !typedDurationMs.value
    ? null
    : manualEntryRangeAt(props.dayKey, start.value, typedDurationMs.value),
)
// a start and a length that each make sense, but not together on this day
const pastMidnight = computed(() => start.value !== null && !!typedDurationMs.value && !range.value)
const canSave = computed(() => !saving.value && !!range.value && !!taskId.value)

function onPicked(id: string) {
  taskId.value = id
}

// a task that does not exist yet: made with the usual new-task dialog, then
// chosen here, so the time goes onto it. Its pickers list what these hold.
async function openNewTask() {
  await Promise.all([clients.load(), projects.load(), workspaces.load()])
  creatingTask.value = true
}
async function onTaskCreated(payload: NewTaskPayload) {
  const id = await createTask(payload)
  if (!id) return // the toast said why; keep the dialog
  await tasks.loadAll()
  taskId.value = id
  creatingTask.value = false
}

async function add() {
  const r = range.value
  if (!canSave.value || !r || !taskId.value) return
  const id = taskId.value
  if (!plan.allows(() => plan.guardTask(id))) return
  saving.value = true
  try {
    const repo = await getRepository()
    await repo.createEntry({ taskId: id, ...r })
    emit('added')
  } catch (e) {
    toasts.show({ message: t('taskInfo.addTimeFailed', { message: (e as Error).message }) })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <AppDialog max-width="460px" :initial-focus="firstFocus" @close="emit('close')">
    <form ref="form" class="stack" data-test="add-day-time" @submit.prevent="add">
      <header class="head">
        <DialogTitle as="h2" class="title">{{
          $t('calendar.addTitle', { day: dayLabel })
        }}</DialogTitle>
        <button
          type="button"
          class="icon"
          :title="$t('common.close')"
          :aria-label="$t('common.close')"
          data-test="add-day-time-close"
          @click="emit('close')"
        >
          <X :size="18" />
        </button>
      </header>

      <div class="task">
        <span class="lbl">{{ $t('calendar.task') }}</span>
        <div class="task-row">
          <button
            type="button"
            class="task-pick secondary"
            data-test="add-day-time-task"
            @click="picking = true"
          >
            <span class="task-title">{{ task?.title ?? $t('calendar.chooseTask') }}</span>
          </button>
          <button
            type="button"
            class="secondary new-task"
            data-test="add-day-time-new-task"
            @click="openNewTask"
          >
            <Plus :size="14" />
            {{ $t('task.new') }}
          </button>
        </div>
      </div>

      <div class="fields">
        <HourMinuteFields
          v-model:hours="startHour"
          v-model:minutes="startMinute"
          :legend="$t('calendar.start')"
          :hours-label="$t('calendar.hour')"
          :minutes-label="$t('calendar.minute')"
          :max-hours="23"
          name="add-day-time-start"
        />
        <HourMinuteFields
          v-model:hours="hours"
          v-model:minutes="minutes"
          :legend="$t('taskInfo.addTimeDuration')"
          :hours-label="$t('calendar.hours')"
          :minutes-label="$t('calendar.minutes')"
          :max-hours="24"
          name="add-day-time-duration"
          autofocus
        />
      </div>

      <p v-if="pastMidnight" class="problem" role="alert" data-test="add-day-time-past-midnight">
        {{ $t('calendar.pastMidnight') }}
      </p>
      <p v-else-if="range" class="muted ends" data-test="add-day-time-ends">
        {{ $t('calendar.ends', { time: fmt.time(range.endTime) }) }}
      </p>

      <div class="actions">
        <button
          type="button"
          class="secondary"
          data-test="add-day-time-cancel"
          @click="emit('close')"
        >
          {{ $t('common.cancel') }}
        </button>
        <button type="submit" :disabled="!canSave" data-test="add-day-time-save">
          {{ $t('taskInfo.addTime') }}
        </button>
      </div>
    </form>
    <TaskPickerModal
      v-if="picking"
      :selected-ids="[]"
      :filter="(task) => tracksTime(task.taskType)"
      @select="onPicked"
      @close="picking = false"
    />
    <TaskModal
      v-if="creatingTask"
      :clients="clients.items"
      :projects="projects.items"
      :workspaces="workspaces.items"
      :preset-client-id="presetClientId ?? undefined"
      timed-only
      @create="onTaskCreated"
      @close="creatingTask = false"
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
  font-size: 1.05rem;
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
.task {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}
.task-row {
  display: flex;
  gap: var(--space-2);
  min-width: 0;
}
.task-pick {
  display: flex;
  flex: 1 1 auto;
  min-width: 0;
  text-align: left;
}
.new-task {
  display: inline-flex;
  flex: none;
  align-items: center;
  gap: var(--space-1);
}
.task-title {
  flex: 1 1 auto;
  min-width: 0;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.fields {
  display: grid;
  /* side by side where they fit, stacked on a phone */
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
  gap: var(--space-3);
}
.lbl {
  font-size: 0.78rem;
  color: var(--text-muted);
}
.problem {
  margin: 0;
  color: var(--danger);
  font-size: 0.85rem;
}
.ends {
  margin: 0;
  font-size: 0.85rem;
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
}
</style>
