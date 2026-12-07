<script setup lang="ts">
// The task's short number, first on a to-do card's line under the title:
// "#12" to the eye, "Task 12" to a screen reader.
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
  position: relative;
  font-size: 0.68rem;
  line-height: 16px;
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
