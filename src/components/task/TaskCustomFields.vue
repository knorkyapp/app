<script setup lang="ts">
import { useRouter } from 'vue-router'
import type { TaskField } from '@/domain/types'
import TaskCustomField from '@/components/task/TaskCustomField.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// The task fields of a task's workspace, client and project, in that order.
// A task with none shows only a way to set them up — no text about what is missing.
// `revision` remounts the fields after a failed save, so a refused draft
// goes back to the stored value.
defineProps<{
  fields: TaskField[]
  values: Map<string, string>
  workspaceId: string
  revision: number
}>()
const emit = defineEmits<{ save: [fieldId: string, value: string | null] }>()

// undefined when no router is installed (component tests); only a click uses it
const router = useRouter()
</script>

<template>
  <div class="custom-fields">
    <TaskCustomField
      v-for="f in fields"
      :key="`${f.id}:${revision}`"
      :field="f"
      :value="values.get(f.id) ?? null"
      @save="(value) => emit('save', f.id, value)"
    />
    <BaseButton
      v-if="fields.length === 0 && workspaceId"
      variant="plain"
      class="set-up"
      data-test="task-fields-set-up"
      @click="router.push(`/workspace/${workspaceId}/edit`)"
    >
      {{ $t('taskInfo.fieldsSetUp') }}
    </BaseButton>
  </div>
</template>

<style scoped>
.custom-fields {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.set-up {
  align-self: flex-start;
  padding: 0;
  border: 0;
  background: none;
  color: var(--primary);
  font: inherit;
  font-size: 0.82rem;
  cursor: pointer;
}
.set-up:hover {
  text-decoration: underline;
}
</style>
