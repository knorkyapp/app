<script setup lang="ts">
import { ref } from 'vue'
import { ChevronRight } from '@lucide/vue'
import type { Task } from '@/domain/types'
import TaskRateField from '@/components/task/TaskRateField.vue'

// The task's fields beyond its title and description: the hourly rate for
// now, the custom fields next. Closed until asked for, since most tasks
// keep what they inherit. Its toggle looks like the change history's.
defineProps<{ task: Task }>()

const open = ref(false)
</script>

<template>
  <section class="task-fields" data-test="task-fields">
    <button
      type="button"
      class="toggle"
      :class="{ open }"
      :aria-expanded="open"
      data-test="task-fields-toggle"
      @click="open = !open"
    >
      <ChevronRight class="chevron" :size="16" />
      <span>{{ $t('taskInfo.fields') }}</span>
    </button>
    <div v-if="open" class="body">
      <TaskRateField :task="task" />
    </div>
  </section>
</template>

<style scoped>
.task-fields {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.toggle {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) 0;
  border: 0;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 0.85rem;
  cursor: pointer;
}
.chevron {
  flex: none;
  transition: transform 0.12s ease;
}
.toggle.open .chevron {
  transform: rotate(90deg);
}
.body {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
</style>
