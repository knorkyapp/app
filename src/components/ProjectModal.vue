<script setup lang="ts">
import { ref } from 'vue'
import { DEFAULT_COLOR } from '@/config/colors'
import ColorSwatches from '@/components/ColorSwatches.vue'
import { DialogTitle } from 'reka-ui'
import AppDialog from '@/components/ui/AppDialog.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

const props = defineProps<{
  initialName?: string
  initialColor?: string
  title?: string
  submitLabel?: string
}>()
const emit = defineEmits<{ submit: [{ name: string; color: string }]; close: [] }>()

const name = ref(props.initialName ?? '')
const color = ref(props.initialColor ?? DEFAULT_COLOR)

function submit() {
  const n = name.value.trim()
  if (n === '') return
  emit('submit', { name: n, color: color.value })
}
</script>

<template>
  <AppDialog max-width="380px" data-test="project-modal" @close="emit('close')">
    <DialogTitle as="h2">{{ title ?? $t('tasks.newProject') }}</DialogTitle>
    <form class="stack" @submit.prevent="submit">
      <label class="field">
        <span class="lbl">{{ $t('project.name') }}</span>
        <input
          v-model="name"
          data-test="project-name-input"
          :placeholder="$t('project.namePlaceholder')"
        />
      </label>
      <div class="field">
        <span class="lbl">{{ $t('project.color') }}</span>
        <ColorSwatches v-model="color" />
      </div>
      <div class="choices">
        <BaseButton variant="primary" data-test="project-create" @click="submit">
          {{ submitLabel ?? $t('common.create') }}
        </BaseButton>
        <BaseButton data-test="project-cancel" @click="emit('close')">
          {{ $t('common.cancel') }}
        </BaseButton>
      </div>
    </form>
  </AppDialog>
</template>

<style scoped>
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.lbl {
  font-size: 0.85rem;
  color: var(--text-muted);
}
.field input {
  width: 100%;
}
.choices {
  display: flex;
  gap: var(--space-2);
}
</style>
