<script setup lang="ts">
import { ref } from 'vue'
import { Plus, X } from '@lucide/vue'
import { TASK_FIELD_LABEL_MAX, type TaskFieldOption } from '@/domain/types'
import { uuid } from '@/utils/uuid'
import BaseButton from '@/components/ui/BaseButton.vue'

// A selection field's options: rename one where it stands, remove one, add
// one at the end. Every change hands the whole new list up. An option keeps
// its id through a rename, so the tasks that picked it keep it too.
const props = defineProps<{ options: TaskFieldOption[] }>()
const emit = defineEmits<{ change: [options: TaskFieldOption[]] }>()

const newLabel = ref('')

function rename(option: TaskFieldOption, event: Event) {
  const input = event.target as HTMLInputElement
  const label = input.value.trim()
  // an emptied option keeps its name: removing it is the other button
  if (!label) {
    input.value = option.label
    return
  }
  if (label === option.label) return
  emit(
    'change',
    props.options.map((o) => (o.id === option.id ? { ...o, label } : o)),
  )
}

function remove(id: string) {
  emit(
    'change',
    props.options.filter((o) => o.id !== id),
  )
}

function add() {
  const label = newLabel.value.trim()
  if (!label) return
  emit('change', [...props.options, { id: uuid(), label }])
  newLabel.value = ''
}
</script>

<template>
  <div class="options">
    <span class="lbl">{{ $t('taskFields.options') }}</span>
    <div v-for="(o, i) in options" :key="o.id" class="option">
      <input
        type="text"
        :value="o.label"
        data-test="option-label"
        :maxlength="TASK_FIELD_LABEL_MAX"
        :aria-label="$t('taskFields.optionAria', { n: i + 1 })"
        @blur="rename(o, $event)"
        @keydown.enter="($event.target as HTMLInputElement).blur()"
      />
      <BaseButton
        variant="plain"
        class="icon"
        data-test="option-remove"
        :title="$t('taskFields.removeOption', { name: o.label })"
        :aria-label="$t('taskFields.removeOption', { name: o.label })"
        @click="remove(o.id)"
      >
        <X :size="14" />
      </BaseButton>
    </div>
    <div class="option">
      <input
        v-model="newLabel"
        type="text"
        data-test="option-new"
        :maxlength="TASK_FIELD_LABEL_MAX"
        :placeholder="$t('taskFields.optionPlaceholder')"
        :aria-label="$t('taskFields.optionPlaceholder')"
        @keydown.enter="add"
      />
      <BaseButton
        variant="plain"
        class="icon"
        data-test="option-add"
        :title="$t('taskFields.addOption')"
        :aria-label="$t('taskFields.addOption')"
        @click="add"
      >
        <Plus :size="14" />
      </BaseButton>
    </div>
  </div>
</template>

<style scoped>
.options {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding-left: var(--space-3);
  border-left: 2px solid var(--border);
}
.lbl {
  font-size: 0.8rem;
  color: var(--text-muted);
}
.option {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.option input {
  flex: 1 1 auto;
  min-width: 0;
}
.option button {
  flex: none;
}
.icon {
  display: inline-flex;
  padding: var(--space-1);
  border: 0;
  background: none;
  color: var(--text-muted);
  cursor: pointer;
}
.icon:hover {
  color: var(--text);
}
</style>
