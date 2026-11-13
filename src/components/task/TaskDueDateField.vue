<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { X } from '@lucide/vue'
import type { Task } from '@/domain/types'
import { useTasksStore } from '@/stores/tasks'
import { useToastsStore } from '@/stores/toasts'
import { isDueDate } from '@/utils/dueDate'
import { isPlanLimitError } from '@/capabilities/planLimitError'

// The day a task is due, in its details: the browser's own date picker, and
// a button that takes the date away. A date does not move the task in a list.
const props = defineProps<{ task: Task }>()

const { t } = useI18n()
const tasks = useTasksStore()
const toasts = useToastsStore()

const draft = ref(props.task.dueDate ?? '')
watch(
  () => props.task.dueDate,
  (day) => (draft.value = day ?? ''),
)

async function save(day: string | null) {
  if (day === props.task.dueDate) return
  try {
    await tasks.update({ ...props.task, dueDate: day }, props.task)
  } catch (e) {
    draft.value = props.task.dueDate ?? ''
    if (isPlanLimitError(e)) return // the upgrade window says why
    toasts.show({ message: t('taskInfo.dueFailed', { message: (e as Error).message }) })
  }
}

// a half-typed date is left in the field until it is a whole day
function onChange() {
  if (draft.value === '') void save(null)
  else if (isDueDate(draft.value)) void save(draft.value)
}
</script>

<template>
  <div class="due-field">
    <label class="lbl" for="task-due-date">{{ $t('taskInfo.dueDate') }}</label>
    <input
      id="task-due-date"
      v-model="draft"
      type="date"
      name="task-due-date"
      autocomplete="off"
      class="due-input"
      data-test="task-due-date"
      @change="onChange"
    />
    <button
      v-if="task.dueDate"
      type="button"
      class="icon clear"
      data-test="task-due-clear"
      :title="$t('taskInfo.clearDueDate')"
      :aria-label="$t('taskInfo.clearDueDate')"
      @click="save(null)"
    >
      <X :size="14" />
    </button>
  </div>
</template>

<style scoped>
.due-field {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
}
.lbl {
  font-size: 0.85rem;
  color: var(--text-muted);
}
.due-input {
  font: inherit;
  font-size: 0.85rem;
}
</style>
