<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { Check, X } from '@lucide/vue'
import { useTagCreate } from '@/composables/useTagCreate'
import TagColorSwatches from '@/components/TagColorSwatches.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// Makes a tag from the task side. Settings owns the tag list, but a tag is
// almost always wanted while looking at the task that needs it, and walking to
// settings and back loses the task. The checks and the save are the settings
// page's own (useTagCreate); the new tag's id goes to TagPicker, which puts it
// on the task straight away.
const props = defineProps<{ workspaceId: string }>()
const emit = defineEmits<{ created: [string]; cancel: [] }>()

const {
  name: newName,
  color: newColor,
  error: createError,
  saving,
  submit,
} = useTagCreate(() => props.workspaceId)
const nameInput = ref<HTMLInputElement | null>(null)

onMounted(() => void nextTick(() => nameInput.value?.focus()))

async function submitCreate() {
  const created = await submit()
  if (created) emit('created', created.id)
}
</script>

<template>
  <div class="tag-create">
    <div class="create-row" data-test="tag-create-row">
      <TagColorSwatches v-model="newColor" test-prefix="tag-create-color" />
      <input
        ref="nameInput"
        v-model="newName"
        type="text"
        name="tag-label"
        autocomplete="off"
        class="name-input"
        data-test="tag-create-name"
        :aria-label="$t('tags.namePlaceholder')"
        :placeholder="$t('tags.namePlaceholder')"
        @keyup.enter="submitCreate"
        @keydown.escape.stop.prevent="emit('cancel')"
      />
      <!-- a tick and a cross rather than "Save" and "Cancel": the form sits in
           the narrow drawer, where the words pushed the name onto a line of
           its own. Their names stay, for the tooltip and screen readers. -->
      <div class="actions">
        <BaseButton
          variant="plain"
          class="icon-btn confirm"
          data-test="tag-create-submit"
          :disabled="saving"
          :aria-label="$t('common.save')"
          :title="$t('common.save')"
          @click="submitCreate"
        >
          <Check :size="16" :stroke-width="2.5" />
        </BaseButton>
        <BaseButton
          variant="ghost"
          class="icon-btn"
          data-test="tag-create-cancel"
          :aria-label="$t('common.cancel')"
          :title="$t('common.cancel')"
          @click="emit('cancel')"
        >
          <X :size="16" />
        </BaseButton>
      </div>
    </div>
    <p v-if="createError" class="error" data-test="tag-create-error">{{ createError }}</p>
  </div>
</template>

<style scoped>
.tag-create {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.create-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
}
.actions {
  display: flex;
  gap: var(--space-1);
}
.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-1) var(--space-2);
}
.name-input {
  flex: 1 1 8rem;
  min-width: 6rem;
}
.error {
  margin: 0;
  font-size: 0.85rem;
}
</style>
