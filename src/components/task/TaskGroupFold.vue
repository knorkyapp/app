<script setup lang="ts">
import { ChevronDown, ChevronRight } from '@lucide/vue'

// Folds a group head's children away, and says how many there are: a small
// chip after the title, now that the group's play lane holds the card's
// leading edge.
defineProps<{ count: number; collapsed: boolean }>()
const emit = defineEmits<{ toggle: [] }>()
</script>

<template>
  <button
    type="button"
    class="fold"
    data-test="collapse-group"
    :title="collapsed ? $t('tasks.expandGroup') : $t('tasks.collapseGroup')"
    :aria-label="collapsed ? $t('tasks.expandGroup') : $t('tasks.collapseGroup')"
    :aria-expanded="!collapsed"
    @click.stop="emit('toggle')"
  >
    <span class="count">{{ count }}</span>
    <ChevronRight v-if="collapsed" :size="14" />
    <ChevronDown v-else :size="14" />
  </button>
</template>

<style scoped>
.fold {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  height: 24px;
  padding: 0 4px 0 8px;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 0.8rem;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.fold:hover {
  background: color-mix(in srgb, var(--text) 7%, transparent);
  color: var(--text);
}
</style>
