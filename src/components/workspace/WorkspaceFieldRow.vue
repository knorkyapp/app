<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronDown, ChevronUp, Trash2 } from '@lucide/vue'
import { TASK_FIELD_LABEL_MAX, type TaskField, type TaskFieldOption } from '@/domain/types'
import { useTaskFieldsStore } from '@/stores/taskFields'
import { useToastsStore } from '@/stores/toasts'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import FieldOptionsEditor from './FieldOptionsEditor.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// One of the workspace's task fields: its name (saved when left), its type
// (fixed once made, so shown, not offered), its place in the order, and for
// a selection its options. Deleting asks first; the values stay stored.
const props = defineProps<{ field: TaskField; first: boolean; last: boolean }>()

const { t } = useI18n()
const store = useTaskFieldsStore()
const toasts = useToastsStore()

const confirming = ref(false)

async function attempt(work: () => Promise<unknown>) {
  try {
    await work()
  } catch (e) {
    toasts.show({ message: t('taskFields.saveFailed', { message: (e as Error).message }) })
  }
}

function rename(event: Event) {
  const input = event.target as HTMLInputElement
  const label = input.value.trim()
  // an emptied name goes back: deleting the field is its own button
  if (!label) {
    input.value = props.field.label
    return
  }
  if (label === props.field.label) return
  void attempt(() => store.update({ ...props.field, label }, props.field))
}

function changeOptions(options: TaskFieldOption[]) {
  void attempt(() => store.update({ ...props.field, config: { options } }, props.field))
}

function remove() {
  confirming.value = false
  void attempt(() => store.remove(props.field.id))
}
</script>

<template>
  <li class="field-row" data-test="field-row">
    <div class="line">
      <input
        type="text"
        class="label"
        :value="field.label"
        data-test="field-label"
        :maxlength="TASK_FIELD_LABEL_MAX"
        :aria-label="$t('taskFields.labelAria')"
        @blur="rename"
        @keydown.enter="($event.target as HTMLInputElement).blur()"
      />
      <div class="actions">
        <BaseButton
          variant="plain"
          class="icon"
          data-test="field-up"
          :disabled="first"
          :title="$t('taskFields.moveUp', { name: field.label })"
          :aria-label="$t('taskFields.moveUp', { name: field.label })"
          @click="attempt(() => store.move(field.id, 'up'))"
        >
          <ChevronUp :size="16" />
        </BaseButton>
        <BaseButton
          variant="plain"
          class="icon"
          data-test="field-down"
          :disabled="last"
          :title="$t('taskFields.moveDown', { name: field.label })"
          :aria-label="$t('taskFields.moveDown', { name: field.label })"
          @click="attempt(() => store.move(field.id, 'down'))"
        >
          <ChevronDown :size="16" />
        </BaseButton>
        <BaseButton
          variant="plain"
          class="icon danger"
          data-test="field-delete"
          :title="$t('taskFields.deleteAria', { name: field.label })"
          :aria-label="$t('taskFields.deleteAria', { name: field.label })"
          @click="confirming = true"
        >
          <Trash2 :size="15" />
        </BaseButton>
      </div>
    </div>
    <span class="type" data-test="field-type">{{ $t(`taskFields.type.${field.type}`) }}</span>
    <FieldOptionsEditor
      v-if="field.type === 'select'"
      :options="field.config.options"
      @change="changeOptions"
    />
    <ConfirmDialog
      v-if="confirming"
      :title="$t('taskFields.deleteTitle', { name: field.label })"
      :message="$t('taskFields.deleteDesc')"
      :confirm-label="$t('taskFields.delete')"
      danger
      @confirm="remove"
      @cancel="confirming = false"
    />
  </li>
</template>

<style scoped>
.field-row {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: var(--space-2) 0;
  border-bottom: 1px solid var(--border);
}
/* the name gives way; the three buttons stay whole beside it */
.line {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.label {
  flex: 1 1 auto;
  min-width: 0;
}
.type {
  font-size: 0.8rem;
  color: var(--text-muted);
}
.actions {
  display: flex;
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
.icon:hover:not(:disabled) {
  color: var(--text);
}
.icon:disabled {
  opacity: 0.35;
  cursor: default;
}
.icon.danger:hover {
  color: var(--danger);
}
</style>
