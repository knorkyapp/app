<script setup lang="ts">
import GuestTaskCard from './GuestTaskCard.vue'
import type { GuestTask } from './useGuestPage'

// One list of the guest's page: the open to-dos or the done ones, as cards.
defineProps<{ title: string; tasks: GuestTask[]; busy: Set<string>; test: string }>()
const emit = defineEmits<{
  toggle: [task: GuestTask]
  rename: [task: GuestTask, title: string]
  open: [task: GuestTask]
}>()
</script>

<template>
  <section v-if="tasks.length" class="list" :data-test="test">
    <h2>{{ title }}</h2>
    <ul class="todos">
      <GuestTaskCard
        v-for="task in tasks"
        :key="task.id"
        :task="task"
        :busy="busy.has(task.id)"
        @toggle="emit('toggle', task)"
        @rename="emit('rename', task, $event)"
        @open="emit('open', task)"
      />
    </ul>
  </section>
</template>

<style scoped>
.list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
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
</style>
