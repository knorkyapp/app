<script setup lang="ts">
import { ref } from 'vue'
import TaskTodoLane from '@/components/task/TaskTodoLane.vue'
import TaskTitle from '@/components/task/TaskTitle.vue'
import TaskDoneLane from '@/components/task/TaskDoneLane.vue'
import type { GuestTask } from './useGuestPage'

// A guest's to-do, drawn like a to-do card in the app (TaskCard): the to-do
// mark, the title renamed in place from its pencil, and the done lane. Only
// what a guest may do: no timer, no time, no opening the task.
const props = defineProps<{ task: GuestTask; busy: boolean }>()
const emit = defineEmits<{ toggle: []; rename: [title: string] }>()

const editing = ref(false)
/** Extra height while the title is edited (TaskTitle measures it). */
const grow = ref(0)

/** TaskTitle reads only the title, and marks a non-billable task: none here. */
const shown = () => ({ title: props.task.title, billable: true })
</script>

<template>
  <li
    class="task"
    :class="{ done: task.done }"
    :style="{ '--grow': `${grow}px` }"
    data-test="guest-todo"
  >
    <div class="card-row">
      <TaskTodoLane />
      <TaskTitle
        v-model:editing="editing"
        :task="shown()"
        :struck="task.done || busy"
        renamable
        @rename="emit('rename', $event)"
        @grow="grow = $event"
      />
      <TaskDoneLane :done="task.done" :leaving="busy" @click="emit('toggle')" />
    </div>
  </li>
</template>

<style scoped src="../components/task/cardBase.css"></style>
<style scoped>
.task {
  cursor: default; /* nothing opens from a guest's card */
  transition: height 0.22s cubic-bezier(0.4, 0, 0.2, 1);
}
.task.done {
  background: color-mix(in srgb, var(--surface) 70%, var(--bg));
}
/* A phone has no hover to bring the pencil and the tick forward: they stay. */
@media (hover: none) {
  .task :deep(.rename),
  .task :deep(.done-lane svg) {
    opacity: 1;
  }
}
@media (prefers-reduced-motion: reduce) {
  .task {
    transition-duration: 0.01ms;
  }
}
</style>
