<script setup lang="ts">
// One destructive action: what it does, then its red button (the slot,
// `class="danger-btn"`) under the text, as every settings row has its control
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
.danger-row :slotted(.danger-btn) {
  padding: var(--space-1) var(--space-3);
  font-size: 0.875rem;
}

/* phone: the width of PHONE_MAX_WIDTH (src/composables/useIsPhone.ts) */
@media (max-width: 640px) {
  .danger-row :slotted(.danger-btn) {
    min-height: 44px;
  }
}
</style>
