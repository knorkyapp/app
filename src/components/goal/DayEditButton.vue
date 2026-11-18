<script setup lang="ts">
import { Pencil } from '@lucide/vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// The pencil over a month-plan day's corner, which opens the day's own time.
// Only with a mouse, and only while it is over the day (`.day-slot`): on a
// touch screen a long press opens the same dialog, and a hidden button would
// catch taps on the corner. It is out of the Tab order: 31 more stops would
// bury the calendar, and the day's own button opens the same dialog with the
// context-menu key.
defineProps<{ label: string; dateKey: string }>()
const emit = defineEmits<{ edit: [] }>()
</script>

<template>
  <BaseButton
    variant="plain"
    class="day-edit"
    tabindex="-1"
    :aria-label="label"
    :title="label"
    :data-test="`goal-month-edit-${dateKey}`"
    @click="emit('edit')"
  >
    <Pencil :size="11" />
  </BaseButton>
</template>

<style scoped>
.day-edit {
  display: none;
}
@media (hover: hover) {
  /* it covers the share tick while it shows */
  .day-edit {
    position: absolute;
    top: 1px;
    right: 1px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    height: 18px;
    padding: 0;
    /* 3:1 against a tinted cell, not only against the plain surface */
    border: 1px solid color-mix(in srgb, var(--text) 30%, var(--border));
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text);
    cursor: pointer;
    opacity: 0;
    pointer-events: none;
    transition: opacity 0.12s ease;
  }
  /* also while the focus is on it: the dialog gives it back on closing */
  .day-slot:hover .day-edit,
  .day-edit:focus {
    opacity: 1;
    pointer-events: auto;
  }
  .day-edit:hover {
    border-color: var(--primary);
    color: var(--primary);
  }
}
@media (prefers-reduced-motion: reduce) {
  .day-edit {
    transition: none;
  }
}
</style>
