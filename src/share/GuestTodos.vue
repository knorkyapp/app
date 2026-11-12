<script setup lang="ts">
import type { GuestTask } from './useGuestPage'

// One list of the guest's page: the open to-dos or the done ones. Each is a
// real checkbox, named by its to-do for screen readers.
defineProps<{ title: string; tasks: GuestTask[]; busy: Set<string>; test: string }>()
const emit = defineEmits<{ toggle: [task: GuestTask] }>()
</script>

<template>
  <section v-if="tasks.length" class="card" :data-test="test">
    <h2>{{ title }}</h2>
    <ul class="todos">
      <li v-for="task in tasks" :key="task.id" :class="{ done: task.done }">
        <input
          :id="`todo-${task.id}`"
          type="checkbox"
          :checked="task.done"
          :disabled="busy.has(task.id)"
          :aria-label="
            $t(task.done ? 'share.guest.markOpen' : 'share.guest.markDone', { title: task.title })
          "
          data-test="guest-todo-check"
          @change="emit('toggle', task)"
        />
        <label :for="`todo-${task.id}`" data-test="guest-todo-title">{{ task.title }}</label>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.card {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
h2 {
  margin: 0;
  font-size: 1rem;
}
.todos {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.todos li {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  overflow-wrap: anywhere;
}
.todos input {
  flex: none;
  width: 18px;
  height: 18px;
  margin: 2px 0 0;
}
.done label {
  color: var(--text-muted);
  text-decoration: line-through;
}
</style>
