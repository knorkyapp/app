<script setup lang="ts">
import { Star } from '@lucide/vue'
import type { Task } from '@/domain/types'
import { useTaskMarks } from '@/composables/useTaskMarks'
import AppTooltip from '@/components/ui/AppTooltip.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// The left slot of a to-do card, where a timed task has its play button: a
// star that marks the to-do important (the Important list on the My Day page).
// Same width as the play lane, so titles line up with the timed cards.
const props = defineProps<{ task: Task }>()
const marks = useTaskMarks()
</script>

<template>
  <AppTooltip :label="$t(task.starred ? 'myDay.unstar' : 'myDay.star', { title: task.title })">
    <BaseButton
      variant="plain"
      class="lane star-lane"
      :class="{ starred: task.starred }"
      data-test="task-star"
      :aria-label="$t('myDay.star', { title: task.title })"
      :aria-pressed="task.starred"
      @click.stop="marks.setStarred(props.task, !task.starred)"
    >
      <Star :size="18" :fill="task.starred ? 'currentColor' : 'none'" />
    </BaseButton>
  </AppTooltip>
</template>

<style scoped src="./lane.css"></style>
<style scoped>
/* no divider: the star sits in the card like the list glyph it replaces */
.star-lane::after {
  display: none;
}
.star-lane {
  color: var(--text-muted);
}
.star-lane:not(.starred) :deep(svg) {
  opacity: 0.6;
}
.star-lane:hover {
  color: var(--text);
  background: color-mix(in srgb, var(--primary) 10%, transparent);
}
.star-lane:hover :deep(svg) {
  opacity: 1;
}
.star-lane.starred {
  color: var(--primary);
}
</style>
