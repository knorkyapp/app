<script setup lang="ts">
import { ChevronDown, ChevronRight } from '@lucide/vue'
import AppTooltip from '@/components/ui/AppTooltip.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// Folds a group head's children away, and says how many there are: a small
// chip centred on the card's bottom border, half over the card and half below
// it, right where the children hang from (the card leaves it unclipped).
defineProps<{ count: number; collapsed: boolean }>()
const emit = defineEmits<{ toggle: [] }>()
</script>

<template>
  <AppTooltip :label="collapsed ? $t('tasks.expandGroup') : $t('tasks.collapseGroup')">
    <BaseButton
      variant="plain"
      class="fold"
      data-test="collapse-group"
      :aria-label="collapsed ? $t('tasks.expandGroup') : $t('tasks.collapseGroup')"
      :aria-expanded="!collapsed"
      @click.stop="emit('toggle')"
    >
      <span class="count">{{ count }}</span>
      <ChevronRight v-if="collapsed" :size="14" />
      <ChevronDown v-else :size="14" />
    </BaseButton>
  </AppTooltip>
</template>

<style scoped>
.fold {
  position: absolute;
  left: 50%;
  bottom: 0;
  translate: -50% 50%;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: 1px;
  height: 20px;
  padding: 0 3px 0 7px;
  border: 1px solid var(--border);
  border-radius: 999px;
  /* opaque, so the card's border does not run through it */
  background: var(--surface);
  color: var(--text-muted);
  font: inherit;
  font-size: 0.75rem;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease,
    border-color 0.12s ease;
}
.fold:hover {
  background: color-mix(in srgb, var(--text) 7%, var(--surface));
  border-color: color-mix(in srgb, var(--text) 25%, var(--border));
  color: var(--text);
}
</style>
