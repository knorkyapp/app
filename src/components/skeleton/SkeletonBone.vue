<script setup lang="ts">
// One grey shape in a skeleton, sized like the text or control it stands for.
withDefaults(defineProps<{ width?: string; height?: string; round?: boolean }>(), {
  width: '100%',
  height: '1em',
  round: false,
})
</script>

<template>
  <span class="skeleton-bone" :class="{ round }" :style="{ width, height }" />
</template>

<style scoped>
.skeleton-bone {
  display: block;
  flex: none;
  max-width: 100%;
  border-radius: var(--radius-sm);
  background: color-mix(in srgb, var(--text-muted) 16%, transparent);
  animation: skeleton-pulse 1.6s ease-in-out infinite;
}
.round {
  border-radius: 999px;
}
@keyframes skeleton-pulse {
  50% {
    opacity: 0.55;
  }
}
@media (prefers-reduced-motion: reduce) {
  .skeleton-bone {
    animation: none;
  }
}
</style>
