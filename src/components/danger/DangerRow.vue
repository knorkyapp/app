<script setup lang="ts">
// One destructive action: what it does, then its red button (the slot,
// a BaseButton with variant="danger") under the text, as every settings row has its control
// (SettingRow). Rows that follow each other get a hairline between them.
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
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
}
.danger-row + .danger-row {
  padding-top: var(--space-3);
  border-top: 1px solid var(--border);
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
/* phone: the width of PHONE_MAX_WIDTH (src/composables/useIsPhone.ts) */
@media (max-width: 640px) {
  .danger-row :slotted(.base-btn--danger) {
    min-height: 44px;
  }
}
</style>
