<script setup lang="ts">
defineProps<{ size?: number }>()
</script>

<template>
  <svg :width="size ?? 16" :height="size ?? 16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <rect x="1" y="1" width="14" height="14" rx="3.5" stroke="currentColor" stroke-width="1.5" />
    <path d="M6 4.5v7h4.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
  </svg>
</template>
