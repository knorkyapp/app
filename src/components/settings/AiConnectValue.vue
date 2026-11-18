<script setup lang="ts">
import { useCopyFeedback } from '@/composables/useCopyFeedback'
import BaseButton from '@/components/ui/BaseButton.vue'

// One value to paste into an AI client, with its name and a copy button.
// Used inside a <dl>; `copyTest` names the button for tests.
const props = defineProps<{ label: string; value: string; copyTest: string }>()
const { copied, copy } = useCopyFeedback()
</script>

<template>
  <dt>{{ props.label }}</dt>
  <dd>
    <code>{{ props.value }}</code>
    <BaseButton variant="primary" :data-test="props.copyTest" @click="copy(props.value)">
      {{ copied ? $t('settings.aiAssistantCopied') : $t('settings.aiAssistantCopy') }}
    </BaseButton>
  </dd>
</template>

<style scoped>
dt {
  font-weight: 500;
  margin-top: var(--space-2);
}
dd {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: var(--space-1) 0 0;
}
code {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius-sm);
  background: var(--surface-hover);
  user-select: all;
}
button {
  flex: none;
}
</style>
