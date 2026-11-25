<script setup lang="ts">
import { computed } from 'vue'
import { Star, Sun } from '@lucide/vue'
import type { Task } from '@/domain/types'
import { useTaskMarks } from '@/composables/useTaskMarks'
import { useToday } from '@/composables/useToday'
import AppTooltip from '@/components/ui/AppTooltip.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// A task's star (Important) and sun (My Day) as buttons, on its card: shown on
// hover over the title's end, or in a phone's action strip (TaskTitleCell).
// `star` / `sun`: which of the two the card offers here.
const props = defineProps<{ task: Task; star: boolean; sun: boolean }>()
const marks = useTaskMarks()
const today = useToday()
const onMyDay = computed(() => props.task.myDay === today.value)
const starLabel = computed(() => (props.task.starred ? 'myDay.unstar' : 'myDay.star'))
const sunLabel = computed(() => (onMyDay.value ? 'myDay.remove' : 'myDay.add'))
</script>

<template>
  <AppTooltip v-if="star" :label="$t(starLabel, { title: task.title })">
    <BaseButton
      variant="plain"
      class="mark star"
      :class="{ on: task.starred }"
      data-test="mark-star"
      :aria-label="$t('myDay.star', { title: task.title })"
      :aria-pressed="task.starred"
      @click.stop="marks.setStarred(props.task, !task.starred)"
    >
      <Star :size="15" :fill="task.starred ? 'currentColor' : 'none'" />
    </BaseButton>
  </AppTooltip>
  <AppTooltip v-if="sun" :label="$t(sunLabel, { title: task.title })">
    <BaseButton
      variant="plain"
      class="mark sun"
      :class="{ on: onMyDay }"
      data-test="mark-sun"
      :aria-label="$t('myDay.add', { title: task.title })"
      :aria-pressed="onMyDay"
      @click.stop="marks.setOnMyDay(props.task, !onMyDay, today)"
    >
      <Sun :size="15" :fill="onMyDay ? 'currentColor' : 'none'" />
    </BaseButton>
  </AppTooltip>
</template>

<style scoped>
.mark {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: var(--surface);
  color: var(--text-muted);
  cursor: pointer;
}
.mark:hover {
  color: var(--text);
  background: var(--surface-hover);
}
.mark:focus-visible {
  outline: 2px solid var(--primary);
  outline-offset: 1px;
}
/* set: the primary colour, as the to-do's star lane and My Day's sun */
.mark.on {
  color: var(--primary);
}
</style>
