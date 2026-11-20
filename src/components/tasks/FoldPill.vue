<script setup lang="ts">
import { ChevronRight } from '@lucide/vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// The pill that folds a list away: a chevron, the list's name and its count,
// all one disclosure button. The tasks page's Done section uses it, and so
// does the guest page's done list. `controls` is the id of the list it folds.
defineProps<{ label: string; count: number; open: boolean; controls: string }>()
const emit = defineEmits<{ toggle: [] }>()
</script>

<template>
  <BaseButton
    variant="plain"
    class="fold-pill"
    :class="{ open }"
    :aria-expanded="open"
    :aria-controls="controls"
    @click="emit('toggle')"
  >
    <ChevronRight class="chev" :size="16" aria-hidden="true" />
    <span>{{ label }}</span>
    <span class="fold-count">{{ count }}</span>
  </BaseButton>
</template>

<style scoped>
.fold-pill {
  display: inline-flex;
  border: none;
  background: transparent;
  cursor: pointer;
  align-items: center;
  gap: var(--space-2);
  width: fit-content;
  padding: var(--space-1) var(--space-3) var(--space-1) var(--space-2);
  border-radius: 999px;
  color: var(--text-muted);
  font-size: 0.8rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  user-select: none;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.fold-pill:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.chev {
  transition: transform 0.18s ease;
}
.open .chev {
  transform: rotate(90deg);
}
.fold-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.25rem;
  height: 1.25rem;
  padding: 0 0.35rem;
  border-radius: 999px;
  background: var(--surface-hover);
  color: var(--text-muted);
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0;
}
@media (prefers-reduced-motion: reduce) {
  .chev {
    transition: none;
  }
}
</style>
