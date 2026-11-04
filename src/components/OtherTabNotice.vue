<script setup lang="ts">
import { Info } from '@lucide/vue'
import { useBlockedByOtherTab } from '@/composables/useBlockedByOtherTab'

const blocked = useBlockedByOtherTab()
</script>

<template>
  <div v-if="blocked" class="other-tab" role="status" data-test="other-tab-notice">
    <Info :size="16" class="icon" aria-hidden="true" />
    <span>{{ $t('sync.otherTabAsleep') }}</span>
  </div>
</template>

<style scoped>
/* The shape of the other strips above the page: SyncPausedBanner's hint. */
.other-tab {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-4);
  border-bottom: 1px solid var(--border);
  border-radius: var(--radius-lg) var(--radius-lg) 0 0;
  background: var(--primary-soft);
  color: var(--text);
  font-size: 0.85rem;
}
.icon {
  flex: none;
  color: var(--primary);
}
</style>
