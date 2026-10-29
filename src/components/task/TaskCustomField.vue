<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { TaskField } from '@/domain/types'

// One of the workspace's task fields, on one task: a text input, a textarea
// or a select, by the field's type. It saves like the hourly rate beside it —
// a selection on change, text when the field is left (Enter leaves a
// single-line one) — and emits `null` for an empty value, never ''.
const props = defineProps<{ field: TaskField; value: string | null }>()
const emit = defineEmits<{ save: [value: string | null] }>()

const draft = ref(props.value ?? '')
watch(
  () => props.value,
  (v) => (draft.value = v ?? ''),
)

const id = computed(() => `task-field-${props.field.id}`)

// An option removed since the value was picked shows as no choice; the stored
// id stays until the user picks again.
const selected = computed(() =>
  props.field.config.options.some((o) => o.id === props.value) ? (props.value ?? '') : '',
)

function commit(next: string) {
  const value = next.trim() === '' ? null : next
  if (value === props.value) return
  emit('save', value)
}
</script>

<template>
  <div class="custom-field" :data-test="`task-field-${field.id}`">
    <label class="lbl" :for="id">{{ field.label }}</label>
    <select
      v-if="field.type === 'select'"
      :id="id"
      :value="selected"
      @change="commit(($event.target as HTMLSelectElement).value)"
    >
      <option value="">{{ $t('taskInfo.fieldNoChoice') }}</option>
      <option v-for="o in field.config.options" :key="o.id" :value="o.id">{{ o.label }}</option>
    </select>
    <textarea
      v-else-if="field.type === 'textarea'"
      :id="id"
      v-model="draft"
      rows="3"
      @blur="commit(draft)"
    />
    <input
      v-else
      :id="id"
      v-model="draft"
      type="text"
      @blur="commit(draft)"
      @keydown.enter="($event.target as HTMLInputElement).blur()"
    />
  </div>
</template>

<style scoped>
.custom-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}
.lbl {
  font-size: 0.85rem;
  color: var(--text-muted);
}
input,
textarea,
select {
  width: 100%;
  max-width: 100%;
  font: inherit;
}
/* textarea is not covered by the base input rule in tokens.css */
textarea {
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  resize: vertical;
}
textarea:focus {
  outline: 2px solid var(--primary-soft);
  border-color: var(--primary);
}
</style>
