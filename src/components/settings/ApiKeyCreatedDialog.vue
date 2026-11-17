<script setup lang="ts">
import { ref } from 'vue'
import { DialogTitle } from 'reka-ui'
import AppDialog from '@/components/ui/AppDialog.vue'
import { ALERT_LAYER } from '@/components/ui/layers'
import { useCopyFeedback } from '@/composables/useCopyFeedback'
import BaseButton from '@/components/ui/BaseButton.vue'

// The one time a new API key is shown: with a copy button and the warning
// that it will not be shown again. Closing it forgets the key, so only Escape
// or Done closes it; a stray click on the backdrop does not.
defineProps<{ apiKey: string }>()
const emit = defineEmits<{ close: [] }>()

const copy = useCopyFeedback()
const copyButton = ref<InstanceType<typeof BaseButton> | null>(null)
</script>

<template>
  <AppDialog
    max-width="480px"
    :z-index="ALERT_LAYER"
    :backdrop-closes="false"
    :initial-focus="() => copyButton"
    data-test="api-key-created"
    @close="emit('close')"
  >
    <DialogTitle as="h2">{{ $t('settings.apiKeys.createdTitle') }}</DialogTitle>
    <p class="muted">{{ $t('settings.apiKeys.createdWarning') }}</p>
    <code data-test="api-key-value">{{ apiKey }}</code>
    <div class="actions">
      <BaseButton ref="copyButton" data-test="api-key-copy" @click="copy.copy(apiKey)">
        {{ copy.copied.value ? $t('settings.apiKeys.copied') : $t('settings.apiKeys.copy') }}
      </BaseButton>
      <BaseButton variant="primary" data-test="api-key-created-close" @click="emit('close')">
        {{ $t('settings.apiKeys.done') }}
      </BaseButton>
    </div>
  </AppDialog>
</template>

<style scoped>
h2,
p {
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
