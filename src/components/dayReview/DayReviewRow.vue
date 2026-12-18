<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Play } from '@lucide/vue'
import EditableDuration from '@/components/EditableDuration.vue'
import BaseButton from '@/components/ui/BaseButton.vue'
import { useFormat } from '@/composables/useFormat'
import type { DayTaskRow } from '@/utils/dayReview'
import type { Project, Task } from '@/domain/types'

// One task on the day under review: its colour in the day's bar, its name and
// project, which open the task's page, and its time on that day, which a
// click turns into a field. A running timer's time is shown, not edited, as
// in the task's history. Lit while its segment of the bar is pointed at.
const props = defineProps<{
  row: DayTaskRow
  task: Task | null
  project: Project | null
  color: string
  highlighted: boolean
}>()
const emit = defineEmits<{ retime: [ms: number]; open: []; hover: [on: boolean] }>()

const { t } = useI18n()
const fmt = useFormat()
const title = computed(() => props.task?.title.trim() || t('common.unnamedTask'))
</script>

<template>
  <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -- hover only lights the same task elsewhere; nothing happens that the list does not already say -->
  <li
    class="day-row"
    :class="{ active: highlighted }"
    data-test="day-review-row"
    @mouseenter="emit('hover', true)"
    @mouseleave="emit('hover', false)"
  >
    <span class="dot" data-test="day-review-dot" :style="{ background: color }" />
    <BaseButton
      variant="plain"
      class="names"
      data-test="day-review-open"
      :disabled="!task"
      :title="$t('dayReview.openTask', { task: title })"
      @click="emit('open')"
      @focus="emit('hover', true)"
      @blur="emit('hover', false)"
    >
      <span class="title" data-test="day-review-task">{{ title }}</span>
      <span v-if="project" class="project">{{ project.name }}</span>
    </BaseButton>
    <span v-if="row.running" class="running" data-test="day-review-running">
      <Play :size="12" fill="currentColor" role="img" :aria-label="$t('dayReview.running')" />
      {{ fmt.duration(row.totalMs, { seconds: true }) }}
    </span>
    <EditableDuration
      v-else
      :ms="row.totalMs"
      :title="$t('dayReview.editTime', { task: title })"
      @save="emit('retime', $event)"
    />
  </li>
</template>

<style scoped>
.day-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-1);
  border-bottom: 1px solid var(--border);
  border-radius: 4px;
  transition: background 0.12s;
}
.day-row.active {
  background: var(--surface-hover);
}
.dot {
  flex: none;
  width: 10px;
  height: 10px;
  border-radius: 50%;
}
.day-row.active .dot {
  box-shadow: 0 0 0 3px color-mix(in srgb, currentColor 15%, transparent);
}
.names {
  display: flex;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font-weight: 400;
  flex-direction: column;
  align-items: flex-start;
  flex: 1 1 0;
  min-width: 0;
  text-align: left;
}
.names:disabled {
  opacity: 1;
  cursor: default;
}
.names:not(:disabled):hover .title {
  text-decoration: underline;
}
.title,
.project {
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.title {
  font-size: 0.875rem;
}
.project {
  font-size: 0.75rem;
  color: var(--text-muted);
}
.running {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 0 var(--space-1);
  color: var(--primary);
  font-variant-numeric: tabular-nums;
}
</style>
