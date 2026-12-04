<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Play } from '@lucide/vue'
import EditableDuration from '@/components/EditableDuration.vue'
import { useFormat } from '@/composables/useFormat'
import type { DayTaskRow } from '@/utils/dayReview'
import type { Project, Task } from '@/domain/types'

// One task on the day under review: its name, its project, and its time on
// that day, which a click turns into a field. A running timer's time is
// shown, not edited, as in the task's history.
const props = defineProps<{ row: DayTaskRow; task: Task | null; project: Project | null }>()
const emit = defineEmits<{ retime: [ms: number] }>()

const { t } = useI18n()
const fmt = useFormat()
const title = computed(() => props.task?.title.trim() || t('common.unnamedTask'))
</script>

<template>
  <li class="day-row" data-test="day-review-row">
    <span class="dot" :style="{ background: project?.color ?? 'var(--text-muted)' }" />
    <span class="names">
      <span class="title" :title="title" data-test="day-review-task">{{ title }}</span>
      <span v-if="project" class="project">{{ project.name }}</span>
    </span>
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
}
.dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.names {
  display: flex;
  flex-direction: column;
  flex: 1 1 0;
  min-width: 0;
}
.title,
.project {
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
