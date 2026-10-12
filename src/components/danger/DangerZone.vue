<script setup lang="ts">
// The red-framed box at the foot of an editor page, holding its DangerRows.
</script>

<template>
  <div class="card danger-zone" data-test="danger-zone">
    <h2>{{ $t('settings.dangerZone') }}</h2>
    <slot />
  </div>
</template>

<style scoped>
.danger-zone {
  border-color: color-mix(in srgb, var(--danger) 45%, var(--border));
}
.danger-zone h2 {
  color: var(--danger);
  margin: 0 0 var(--space-3);
}
</style>
