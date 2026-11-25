<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Sun } from '@lucide/vue'
import type { Task } from '@/domain/types'
import { useTaskMarks } from '@/composables/useTaskMarks'
import AppTooltip from '@/components/ui/AppTooltip.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// The sun on a task card of the My Day page: puts the task on today's list,
// or takes it off. Sits in the card's `actions` slot, right before the tick.
const props = defineProps<{ task: Task; today: string }>()
const { t } = useI18n()
const marks = useTaskMarks()

const on = computed(() => props.task.myDay === props.today)
const label = computed(() =>
  t(on.value ? 'myDay.remove' : 'myDay.add', { title: props.task.title }),
)
</script>

<template>
  <AppTooltip :label="label">
    <BaseButton
      variant="plain"
      class="sun"
      :class="{ on }"
      data-test="my-day-sun"
      :aria-label="$t('myDay.add', { title: task.title })"
      :aria-pressed="on"
      @click.stop="marks.setOnMyDay(task, !on, today)"
    >
      <Sun :size="16" />
    </BaseButton>
  </AppTooltip>
</template>

<style scoped>
/* the look of the card's own small round buttons (task/cardIcon.css) */
.sun {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.sun:hover {
  background: color-mix(in srgb, var(--text) 7%, transparent);
  color: var(--text);
}
.sun.on {
  color: var(--primary);
}
.sun.on:hover {
  background: var(--primary-soft);
  color: var(--primary);
}
</style>
