<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { TASK_FIELD_LABEL_MAX, TASK_FIELD_TYPES, type TaskFieldType } from '@/domain/types'
import { useTaskFieldsStore, type FieldPlace } from '@/stores/taskFields'
import BaseButton from '@/components/ui/BaseButton.vue'

// A new task field for a workspace, client or project: a name and a type.
// The type cannot change later, so it is chosen here.
const props = defineProps<{ place: FieldPlace }>()

const { t } = useI18n()
const store = useTaskFieldsStore()

const label = ref('')
const type = ref<TaskFieldType>('text')
const error = ref('')

async function add() {
  error.value = ''
  if (!label.value.trim()) {
    error.value = t('taskFields.labelRequired')
    return
  }
  try {
    await store.create({ ...props.place, label: label.value, type: type.value })
    label.value = ''
    type.value = 'text'
  } catch (e) {
    error.value = t('taskFields.saveFailed', { message: (e as Error).message })
  }
}
</script>

<template>
  <div class="add">
    <div class="add-row">
      <input
        v-model="label"
        type="text"
        data-test="field-add-label"
        :maxlength="TASK_FIELD_LABEL_MAX"
        :placeholder="$t('taskFields.labelPlaceholder')"
        :aria-label="$t('taskFields.labelAria')"
        @keydown.enter="add"
      />
      <select v-model="type" data-test="field-add-type" :aria-label="$t('taskFields.typeLabel')">
        <option v-for="ty in TASK_FIELD_TYPES" :key="ty" :value="ty">
          {{ $t(`taskFields.type.${ty}`) }}
        </option>
      </select>
      <BaseButton variant="primary" data-test="field-add" @click="add">{{
        $t('taskFields.add')
      }}</BaseButton>
    </div>
    <p v-if="error" class="error" data-test="field-add-error">{{ error }}</p>
  </div>
</template>

<style scoped>
.add {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.add-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
}
.add-row input {
  flex: 1 1 10rem;
  min-width: 0;
}
.add-row select,
.add-row button {
  flex: none;
}
.error {
  margin: 0;
  color: var(--danger);
  font-size: 0.85rem;
}
</style>
