<script setup lang="ts">
import { computed, inject } from 'vue'
import { useI18n } from 'vue-i18n'
import { CalendarDays } from '@lucide/vue'
import { useSettingsStore } from '@/stores/settings'
import { useToday } from '@/composables/useToday'
import { DATE_LOOK, dueDayText, dueState } from '@/utils/dueDate'
import { formatDate } from '@/utils/datetime'

// A task's due date on its card: "Due today", "Due tomorrow", a weekday or a
// date. An open task past its day says "Overdue" in words as well as in
// colour; a done one only says when it was due.
const props = defineProps<{ day: string; done: boolean }>()

const { t } = useI18n()
// the settings store, or the look a page without it provides (DATE_LOOK)
const settings = inject(DATE_LOOK, null) ?? useSettingsStore()
const today = useToday()

const state = computed(() => (props.done ? 'done' : dueState(props.day, today.value)))
const text = computed(() => {
  const day = dueDayText(props.day, settings.locale, today.value)
  switch (state.value) {
    case 'overdue':
      return t('tasks.due.overdue', { day })
    case 'today':
      return t('tasks.due.today')
    case 'tomorrow':
      return t('tasks.due.tomorrow')
    default:
      return t('tasks.due.on', { day })
  }
})
// the full date, as the app writes dates, for the pointer
const full = computed(() => formatDate(`${props.day}T00:00`, settings.dateFormat, settings.locale))
</script>

<template>
  <span class="chip due" :class="state" data-test="task-due" :title="full">
    <CalendarDays :size="10" aria-hidden="true" />{{ text }}
  </span>
</template>

<style scoped>
.due {
  gap: 3px;
  color: var(--text-muted);
}
/* --primary is not checked as a text colour in every accent: the word goes
   in the text colour, the accent marks the border */
.due.today {
  color: var(--text);
  border-color: var(--primary);
}
.due.overdue {
  color: var(--danger);
  border-color: currentColor;
}
</style>
