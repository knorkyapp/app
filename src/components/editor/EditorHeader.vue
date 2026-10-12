<script setup lang="ts">
import { Check } from '@lucide/vue'

// The head of an editor page (new / edit client, project, workspace): the
// title, an optional subtitle, and the page's one main button in the slot,
// styled by passing it `class="cta"`. `saved` shows the "Saved" flag beside
// the button after a save.
//
// On a phone a subtitled header stacks: text first, then the button across the
// width. Side by side, the button would squeeze the subtitle into a column one
// word wide. A bare title keeps the button beside it; both fit.
defineProps<{ title: string; subtitle?: string; saved?: boolean }>()
</script>

<template>
  <header class="editor-head" :class="{ stacked: subtitle }" data-test="editor-head">
    <div class="head-text">
      <h1>{{ title }}</h1>
      <p v-if="subtitle" class="muted">{{ subtitle }}</p>
    </div>
    <div class="head-actions">
      <Transition name="fade">
        <span v-if="saved" class="saved" data-test="saved-flag">
          <Check :size="15" />
          {{ $t('common.saved') }}
        </span>
      </Transition>
      <slot />
    </div>
  </header>
</template>

<style scoped>
.editor-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-4);
}
.editor-head.stacked {
  align-items: flex-start;
}
.head-text {
  min-width: 0;
}
.head-text h1 {
  margin: 0;
}
.head-text p {
  margin: var(--space-1) 0 0;
  font-size: 0.9rem;
}
.head-actions {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  flex: 0 0 auto;
}
.saved {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  color: var(--success);
  font-size: 0.85rem;
  font-weight: 600;
}
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
.head-actions :slotted(.cta) {
  flex: 0 0 auto;
  padding: var(--space-3) var(--space-6);
  font-size: 0.9rem;
  white-space: nowrap;
  transition:
    transform 0.1s ease,
    filter 0.12s ease;
}
.head-actions :slotted(.cta:active:not(:disabled)) {
  transform: scale(0.97);
}
.head-actions :slotted(.cta:disabled) {
  opacity: 0.45;
  cursor: default;
  filter: none;
}
@media (prefers-reduced-motion: reduce) {
  .head-actions :slotted(.cta) {
    transition: filter 0.12s ease;
  }
  .head-actions :slotted(.cta:active:not(:disabled)) {
    transform: none;
  }
}

/* phone: the width of PHONE_MAX_WIDTH (src/composables/useIsPhone.ts) */
@media (max-width: 640px) {
  .editor-head.stacked {
    flex-direction: column;
    align-items: stretch;
    gap: var(--space-3);
  }
  .editor-head.stacked .head-actions :slotted(.cta) {
    flex: 1 1 auto;
  }
  .head-actions :slotted(.cta) {
    min-height: 44px;
  }
}
</style>
