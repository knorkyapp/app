<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronRight } from '@lucide/vue'
import type { Task } from '@/domain/types'
import { useProjectsStore } from '@/stores/projects'
import { useTaskFieldsStore } from '@/stores/taskFields'
import { useToastsStore } from '@/stores/toasts'
import { useTaskFieldValues } from '@/composables/useTaskFieldValues'
import { tracksTime } from '@/domain/taskTypes'
import TaskRateField from '@/components/task/TaskRateField.vue'
import TaskCustomFields from '@/components/task/TaskCustomFields.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// The task's fields beyond its title and description: its hourly rate, and
// the task fields its workspace, client and project define. Closed until asked for, since most
// tasks keep what they inherit; the toggle says how many fields hold a value,
// so a filled one is not hidden by that. Its toggle looks like the change
// history's.
const props = defineProps<{ task: Task }>()

const { t } = useI18n()
const projects = useProjectsStore()
const taskFields = useTaskFieldsStore()
const toasts = useToastsStore()
const { values, set, reload } = useTaskFieldValues(() => props.task.id)

// whichever page opened these details may not have loaded them
onMounted(() => void taskFields.loadAll())

const open = ref(false)
const revision = ref(0)

const project = computed(() => projects.lookup.get(props.task.projectId) ?? null)
const workspaceId = computed(() => project.value?.workspaceId ?? '')
const fields = computed(() => (project.value ? taskFields.forProject(project.value) : []))
// values of removed fields stay stored, but are neither shown nor counted
const filled = computed(() => fields.value.filter((f) => values.value.has(f.id)).length)

async function save(fieldId: string, value: string | null) {
  try {
    await set(fieldId, value)
  } catch (e) {
    toasts.show({ message: t('taskInfo.fieldFailed', { message: (e as Error).message }) })
    await reload()
    revision.value++
  }
}
</script>

<template>
  <section class="task-fields" data-test="task-fields">
    <BaseButton
      variant="plain"
      class="toggle"
      :class="{ open }"
      :aria-expanded="open"
      data-test="task-fields-toggle"
      @click="open = !open"
    >
      <ChevronRight class="chevron" :size="16" />
      <span>{{ filled ? $t('taskInfo.fieldsCount', { n: filled }) : $t('taskInfo.fields') }}</span>
    </BaseButton>
    <div v-if="open" class="body">
      <TaskRateField v-if="tracksTime(task.taskType)" :task="task" />
      <TaskCustomFields
        :fields="fields"
        :values="values"
        :workspace-id="workspaceId"
        :revision="revision"
        @save="save"
      />
    </div>
  </section>
</template>

<style scoped>
.task-fields {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.toggle {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) 0;
  border: 0;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 0.85rem;
  cursor: pointer;
}
.chevron {
  flex: none;
  transition: transform 0.12s ease;
}
.toggle.open .chevron {
  transform: rotate(90deg);
}
.body {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
</style>
