<script setup lang="ts">
import { TASK_TYPES, type TaskType } from '@/domain/taskTypes'

// The kind of task being made: one labelled radio per type, shown as a
// segmented control. It lists TASK_TYPES, so a new type needs only its label.
// `subtle` is the quiet version beside a main action (the new-task dialog):
// smaller, no frame, the chosen type marked only by a soft fill.
defineProps<{ name: string; label?: string; subtle?: boolean }>()
const type = defineModel<TaskType>({ required: true })
</script>

<template>
  <fieldset class="types" :class="{ subtle }" data-test="task-type">
    <legend class="sr-only">{{ label ?? $t('task.typeLabel') }}</legend>
    <label
      v-for="t in TASK_TYPES"
      :key="t"
      class="type"
      :class="{ active: t === type }"
      :data-test="`task-type-${t}`"
    >
      <input v-model="type" type="radio" :name="name" :value="t" autocomplete="off" />
      {{ $t(`taskType.${t}`) }}
    </label>
  </fieldset>
</template>

<style scoped>
.types {
  display: inline-flex;
  align-self: flex-start;
  gap: var(--space-1);
  min-width: 0;
  margin: 0;
  padding: var(--space-1);
  background: var(--bg);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
}
.type {
  position: relative;
  padding: var(--space-1) var(--space-3);
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  color: var(--text-muted);
  font-size: 0.82rem;
  cursor: pointer;
}
.type:hover {
  color: var(--text);
}
.type.active {
  background: var(--surface);
  border-color: var(--border);
  color: var(--text);
}
.subtle {
  gap: 2px;
  padding: 0;
  background: none;
  border: none;
}
.subtle .type {
  padding: 2px var(--space-2);
  font-size: 0.72rem;
}
.subtle .type.active {
  background: var(--bg);
  border-color: transparent;
}
.type:has(input:focus-visible) {
  outline: 2px solid var(--primary);
  outline-offset: 1px;
}
/* the radio itself is invisible; the label is the control */
.type input,
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  border: 0;
  opacity: 0;
}
</style>
