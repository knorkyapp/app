<script setup lang="ts">
import { VisuallyHidden } from 'reka-ui'

// Holds the place of content that is still loading, in that content's shape,
// so nothing jumps when it arrives. A screen reader hears "Loading…" once;
// the grey shapes themselves are hidden from it. They fade in only after a
// moment, so a fast load never flashes them.
</script>

<template>
  <div class="skeleton-area" role="status" data-test="skeleton">
    <VisuallyHidden>{{ $t('common.loading') }}</VisuallyHidden>
    <div class="skeleton-shapes" aria-hidden="true">
      <slot />
    </div>
  </div>
</template>

<style scoped>
/* the layout given to the area (a column, a row) applies to the shapes */
.skeleton-shapes {
  display: inherit;
  flex-direction: inherit;
  align-items: inherit;
  justify-content: inherit;
  gap: inherit;
  flex: 1;
}
.skeleton-area {
  animation: skeleton-appear 0.2s ease-out 0.15s both;
}
@keyframes skeleton-appear {
  from {
    opacity: 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .skeleton-area {
    animation: none;
  }
}
</style>
