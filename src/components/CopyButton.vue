<script setup lang="ts">
import { Copy, Check } from '@lucide/vue'
import { useCopyFeedback } from '@/composables/useCopyFeedback'
import BaseButton from '@/components/ui/BaseButton.vue'

const props = defineProps<{ text: string; label?: string }>()

const { copied, copy } = useCopyFeedback()
</script>

<template>
  <BaseButton
    variant="plain"
    class="copy"
    :title="label"
    :aria-label="label"
    data-test="copy-btn"
    @click="copy(props.text)"
  >
    <component :is="copied ? Check : Copy" :size="14" />
  </BaseButton>
</template>

<style scoped>
.copy {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
  padding: 0;
  background: none;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  color: var(--text-muted);
  cursor: pointer;
  flex: none;
}
.copy:hover {
  background: var(--surface-hover);
  color: var(--text);
}
</style>
