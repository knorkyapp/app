<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useCopyFeedback } from '@/composables/useCopyFeedback'

// The one time a new API key is shown: with a copy button and the warning
// that it will not be shown again. Closing it forgets the key.
defineProps<{ apiKey: string }>()
const emit = defineEmits<{ close: [] }>()

const copy = useCopyFeedback()
const copyButton = ref<HTMLButtonElement | null>(null)
onMounted(() => copyButton.value?.focus())
</script>

<template>
  <div class="overlay" @keyup.escape="emit('close')">
    <div
      class="dialog card stack"
      role="dialog"
      aria-modal="true"
      aria-labelledby="api-key-created-title"
      data-test="api-key-created"
    >
      <h2 id="api-key-created-title">{{ $t('settings.apiKeys.createdTitle') }}</h2>
      <p class="muted">{{ $t('settings.apiKeys.createdWarning') }}</p>
      <code data-test="api-key-value">{{ apiKey }}</code>
      <div class="actions">
        <button
          ref="copyButton"
          type="button"
          class="secondary"
          data-test="api-key-copy"
          @click="copy.copy(apiKey)"
        >
          {{ copy.copied.value ? $t('settings.apiKeys.copied') : $t('settings.apiKeys.copy') }}
        </button>
        <button type="button" data-test="api-key-created-close" @click="emit('close')">
          {{ $t('settings.apiKeys.done') }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* The same overlay as ConfirmDialog: above menus, below toasts. */
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(20, 28, 44, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 95;
}
.dialog {
  max-width: 480px;
  width: calc(100% - var(--space-8));
}
.dialog h2,
.dialog p {
  margin: 0;
}
code {
  display: block;
  overflow-wrap: anywhere;
  padding: var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--surface-hover);
  user-select: all;
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
}
</style>
