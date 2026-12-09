<script setup lang="ts">
// The task's short number in the corner of a to-do card: "#12" to the eye,
// "Task 12" to a screen reader. It floats over the star lane's corner, takes
// no room and ignores the pointer, so the title never moves and the star
// stays clickable.
defineProps<{ n: number }>()
</script>

<template>
  <span class="task-number" data-test="task-number">
    <span aria-hidden="true">#{{ n }}</span>
    <span class="sr-only">{{ $t('task.number', { n }) }}</span>
  </span>
</template>

<style scoped>
.task-number {
  position: absolute;
  top: 2px;
  left: 6px;
  z-index: 1;
  font-size: 0.65rem;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
  pointer-events: none;
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  border: 0;
  opacity: 0;
}
</style>
