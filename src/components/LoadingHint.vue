<script setup lang="ts">
import { LoaderCircle } from '@lucide/vue'

// Stands where a list's "there are none" message would be while the list is
// still on its way, so an empty screen never claims there is nothing.
</script>

<template>
  <p class="loading-hint" role="status" data-test="loading-hint">
    <LoaderCircle :size="16" class="spin" aria-hidden="true" />
    <span>{{ $t('common.loading') }}</span>
  </p>
</template>

<style scoped>
.loading-hint {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  color: var(--text-muted);
}
.spin {
  flex: none;
  animation: loading-spin 0.9s linear infinite;
}
@keyframes loading-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}
</style>
