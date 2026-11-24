<script setup lang="ts">
import { computed } from 'vue'
import { Check, Star, Sun } from '@lucide/vue'
import type { Task } from '@/domain/types'
import { useTaskMarks } from '@/composables/useTaskMarks'
import type { SuggestionReason } from '@/utils/myDay'
import TaskDueBadge from '@/components/task/TaskDueBadge.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// One task on the My Day page: tick it off, open it, star it, and put it on
// or take it off today. `reason` says why a suggestion is offered.
const props = defineProps<{
  task: Task
  today: string
  project: string
  reason?: SuggestionReason
  reasonDay?: string
}>()
const emit = defineEmits<{ open: [task: Task]; done: [task: Task, done: boolean] }>()
const marks = useTaskMarks()

const onMyDay = computed(() => props.task.myDay === props.today)
</script>

<template>
  <li class="row" :class="{ done: task.done }" data-test="my-day-row" :data-task-id="task.id">
    <BaseButton
      variant="plain"
      class="tick"
      :class="{ on: task.done }"
      data-test="my-day-done"
      :aria-label="$t(task.done ? 'myDay.markOpen' : 'myDay.markDone', { title: task.title })"
      @click="emit('done', task, !task.done)"
    >
      <Check v-if="task.done" :size="14" />
    </BaseButton>
    <div class="body">
      <BaseButton
        variant="plain"
        class="title"
        data-test="my-day-open"
        :aria-label="$t('myDay.open', { title: task.title })"
        @click="emit('open', task)"
      >
        {{ task.title }}
      </BaseButton>
      <span class="meta">
        <span class="project">{{ project }}</span>
        <span v-if="reason" class="reason" data-test="my-day-reason">
          {{ $t(`myDay.reason.${reason}`, { day: reasonDay ?? '' }) }}
        </span>
        <TaskDueBadge v-else-if="task.dueDate" :day="task.dueDate" :done="task.done" />
      </span>
    </div>
    <BaseButton
      variant="ghost"
      icon
      size="sm"
      class="mark"
      :class="{ on: task.starred }"
      data-test="my-day-star"
      :aria-label="$t('myDay.star', { title: task.title })"
      :aria-pressed="task.starred"
      :title="$t(task.starred ? 'myDay.unstar' : 'myDay.star', { title: task.title })"
      @click="marks.setStarred(task, !task.starred)"
    >
      <Star :size="16" :fill="task.starred ? 'currentColor' : 'none'" />
    </BaseButton>
    <BaseButton
      variant="ghost"
      icon
      size="sm"
      class="mark"
      :class="{ on: onMyDay }"
      data-test="my-day-sun"
      :aria-label="$t('myDay.add', { title: task.title })"
      :aria-pressed="onMyDay"
      :title="$t(onMyDay ? 'myDay.remove' : 'myDay.add', { title: task.title })"
      @click="marks.setOnMyDay(task, !onMyDay, today)"
    >
      <Sun :size="16" />
    </BaseButton>
  </li>
</template>

<style scoped>
.row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--border);
}
.row:last-child {
  border-bottom: none;
}
.tick {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1.5px solid var(--text-muted);
  border-radius: 50%;
  background: transparent;
  color: var(--surface);
  cursor: pointer;
}
.tick.on {
  background: var(--primary);
  border-color: var(--primary);
}
.body {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.title {
  max-width: 100%;
  padding: 0;
  border: none;
  background: transparent;
  font: inherit;
  cursor: pointer;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--text);
}
.title:hover {
  text-decoration: underline;
}
.done .title {
  color: var(--text-muted);
  text-decoration: line-through;
}
.meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-xs, 0.75rem);
  color: var(--text-muted);
  min-width: 0;
}
.project {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mark {
  flex: none;
  color: var(--text-muted);
}
.mark.on {
  color: var(--primary);
}
</style>
