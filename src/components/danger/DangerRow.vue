<script setup lang="ts">
// One destructive action: what it does on the left, its red button (the slot,
// `class="danger-btn"`) on the right. On a phone the button goes below the
// text: beside it, it squeezed the explanation into a narrow column.
defineProps<{ title: string; hint?: string }>()
</script>

<template>
  <div class="danger-row" data-test="danger-row">
    <div class="danger-text">
      <strong>{{ title }}</strong>
      <p v-if="hint" class="muted small">{{ hint }}</p>
    </div>
    <slot />
  </div>
</template>

<style scoped>
.danger-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
}
.danger-text {
  min-width: 0;
}
.danger-text strong {
  display: block;
}
.small {
  font-size: 0.85rem;
  margin: var(--space-1) 0 0;
}
.danger-row :slotted(.danger-btn) {
  flex: 0 0 auto;
}

/* phone: the width of PHONE_MAX_WIDTH (src/composables/useIsPhone.ts) */
@media (max-width: 640px) {
  .danger-row {
    flex-direction: column;
    gap: var(--space-3);
  }
  .danger-row :slotted(.danger-btn) {
    min-height: 44px;
  }
}
</style>
