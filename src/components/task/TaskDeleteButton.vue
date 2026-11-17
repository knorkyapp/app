<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Trash2 } from '@lucide/vue'
import type { Task } from '@/domain/types'
import { useFormat } from '@/composables/useFormat'
import { refreshAfterTimeEdit } from '@/composables/refreshAfterTimeEdit'
import { useTasksStore } from '@/stores/tasks'
import { useTimerStore } from '@/stores/timer'
import { useToastsStore } from '@/stores/toasts'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// Deleting a task for good, after asking: its tracked time goes with it, on
// every device, and the question says how much. A timer running on it, here
// or elsewhere, is stopped first; the storage refuses a running one.
const props = defineProps<{
  task: Task
  /** Everything ever tracked on the task, which the delete takes with it. */
  trackedMs: number
}>()
const emit = defineEmits<{ deleted: [] }>()

const { t } = useI18n()
const fmt = useFormat()
const tasks = useTasksStore()
const timer = useTimerStore()
const toasts = useToastsStore()

const asking = ref(false)
const busy = ref(false)

const message = computed(() =>
  props.trackedMs > 0
    ? t('taskInfo.deleteDescWithTime', {
        title: props.task.title,
        time: fmt.duration(props.trackedMs),
      })
    : t('taskInfo.deleteDesc', { title: props.task.title }),
)

async function confirm() {
  asking.value = false
  busy.value = true
  try {
    for (const e of timer.runningEntries.filter((x) => x.taskId === props.task.id)) {
      await timer.stop(e.id)
    }
    const title = props.task.title
    // told before the stores reload, while this button is still mounted
    await tasks.remove(props.task.id, () => emit('deleted'))
    toasts.show({ message: t('taskInfo.deleted', { title }) })
    await refreshAfterTimeEdit()
  } catch (e) {
    toasts.show({ message: t('taskInfo.deleteTaskFailed', { message: (e as Error).message }) })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <BaseButton
    variant="ghost"
    class="delete"
    data-test="task-delete"
    :disabled="busy"
    @click="asking = true"
  >
    <Trash2 :size="14" />
    {{ $t('taskInfo.delete') }}
  </BaseButton>
  <ConfirmDialog
    v-if="asking"
    danger
    :title="$t('taskInfo.deleteTitle')"
    :message="message"
    :confirm-label="$t('taskInfo.deleteConfirm')"
    @confirm="confirm"
    @cancel="asking = false"
  />
</template>

<style scoped>
.delete {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  color: var(--danger);
  font-size: 0.82rem;
}
</style>
