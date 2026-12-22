<script setup lang="ts">
import { Star, Sun } from '@lucide/vue'
import type { Task } from '@/domain/types'
import { useTaskMarks } from '@/composables/useTaskMarks'
import { useToday } from '@/composables/useToday'
import { useSettingsStore } from '@/stores/settings'
import BaseButton from '@/components/ui/BaseButton.vue'

// In a task's details: mark it important and put it on today's My Day. The
// only place a timed task gets either, since its card's left slot holds play.
const props = defineProps<{ task: Task }>()
const marks = useTaskMarks()
const today = useToday()
const settings = useSettingsStore()
</script>

<template>
  <div class="marks">
    <BaseButton
      variant="outline"
      size="sm"
      class="mark"
      :class="{ on: task.starred }"
      data-test="task-mark-star"
      :aria-pressed="task.starred"
      @click="marks.setStarred(props.task, !task.starred)"
    >
      <Star :size="14" :fill="task.starred ? 'currentColor' : 'none'" />
      {{ $t('myDay.important') }}
    </BaseButton>
    <BaseButton
      v-if="settings.showMyDay"
      variant="outline"
      size="sm"
      class="mark"
      :class="{ on: task.myDay === today }"
      data-test="task-mark-my-day"
      :aria-pressed="task.myDay === today"
      @click="marks.setOnMyDay(props.task, task.myDay !== today, today)"
    >
      <Sun :size="14" />
      {{ $t('myDay.onMyDay') }}
    </BaseButton>
  </div>
</template>

<style scoped>
.marks {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.mark.on {
  color: var(--primary);
  border-color: var(--primary);
}
</style>
