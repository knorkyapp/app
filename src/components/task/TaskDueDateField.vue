<script setup lang="ts">
import { ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { X } from '@lucide/vue'
import type { Task } from '@/domain/types'
import { useTasksStore } from '@/stores/tasks'
import { useToastsStore } from '@/stores/toasts'
import { isDueDate } from '@/utils/dueDate'
import { isPlanLimitError } from '@/capabilities/planLimitError'
import BaseButton from '@/components/ui/BaseButton.vue'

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
    <!-- The date reads as a value beside its label, like the tracked time
         above it: a box only on hover and while it is being changed. -->
    <span class="due-value">
      <input
        id="task-due-date"
        v-model="draft"
        type="date"
        name="task-due-date"
        autocomplete="off"
        class="due-input"
        :class="{ empty: !draft }"
        data-test="task-due-date"
        @change="onChange"
      />
      <BaseButton
        v-if="task.dueDate"
        variant="plain"
        class="due-clear"
        data-test="task-due-clear"
        :title="$t('taskInfo.clearDueDate')"
        :aria-label="$t('taskInfo.clearDueDate')"
        @click="save(null)"
      >
        <X :size="14" />
      </BaseButton>
    </span>
  </div>
</template>

<style scoped>
.due-field {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.lbl {
  font-size: 0.85rem;
  color: var(--text-muted);
}
.due-value {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}
/* the tracked time's box model (TaskTimeField), so the two values line up
   and nothing moves when the border arrives */
.due-input {
  min-height: 32px;
  padding: var(--space-1) var(--space-2);
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition:
    border-color 0.12s ease,
    background 0.12s ease;
}
.due-input:hover {
  border-color: var(--border);
  background: var(--surface-hover);
}
.due-input:focus {
  border-color: var(--primary);
  background: var(--surface);
  outline: 2px solid var(--primary-soft);
  cursor: text;
}
/* no date yet: the browser's day-month-year hint, quieter than a real date */
.due-input.empty:not(:focus) {
  color: var(--text-muted);
}
.due-input::-webkit-calendar-picker-indicator {
  cursor: pointer;
  opacity: 0.6;
}
.due-input:hover::-webkit-calendar-picker-indicator {
  opacity: 1;
}
/* a quiet round icon button, like the drawer's own close button; the base
   button style is a filled primary, far too loud for taking a date away */
.due-clear {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.due-clear:hover {
  background: var(--surface-hover);
  color: var(--text);
  filter: none;
}
.due-clear:active {
  transform: scale(0.92);
}
</style>
