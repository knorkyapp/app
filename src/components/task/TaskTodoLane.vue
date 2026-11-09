<script setup lang="ts">
import { ListTodo } from '@lucide/vue'

// What fills the transport lane's slot on a task that holds no time (a to-do):
// the same width, so titles line up with the timed cards around it, and a quiet
// list glyph instead of a play. Decorative, not a control.
</script>

<template>
  <span class="todo-lane" data-test="todo-lane" aria-hidden="true">
    <ListTodo :size="18" />
  </span>
</template>

<style scoped>
.todo-lane {
  flex: 0 0 auto;
  align-self: stretch;
  width: var(--lane-w);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  opacity: 0.6;
}
</style>
