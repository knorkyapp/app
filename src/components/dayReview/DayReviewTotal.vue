<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useFormat } from '@/composables/useFormat'
import type { DayTaskRow } from '@/utils/dayReview'

// The day's total, how many tasks it went to, and a bar with a colour per task
// that shows where the day went at a glance. Pointing at a segment lights its
// task in the list below, and the other way round. The bar repeats what the
// rows below say, so a screen reader skips it.
const props = defineProps<{
  totalMs: number
  rows: readonly DayTaskRow[]
  /** The colour and name of a row's task. */
  colorOf: (row: DayTaskRow) => string
  nameOf: (row: DayTaskRow) => string
  /** The task lit in the list, if any. */
  highlighted: string | null
}>()
const emit = defineEmits<{ hover: [taskId: string | null] }>()

const { t } = useI18n()
const fmt = useFormat()

const segments = computed(() =>
  props.rows
    .filter((row) => row.totalMs > 0)
    .map((row) => ({
      id: row.taskId,
      grow: row.totalMs,
      color: props.colorOf(row),
      label: `${props.nameOf(row)}: ${fmt.duration(row.totalMs)}`,
    })),
)
const count = computed(() => t('dayReview.taskCount', { n: props.rows.length }, props.rows.length))
</script>

<template>
  <div class="day-total" data-test="day-review-total">
    <div class="figures">
      <strong class="time" :aria-label="t('dayReview.totalLabel', { time: fmt.duration(totalMs) })">
        {{ fmt.duration(totalMs) }}
      </strong>
      <span class="count" data-test="day-review-count">{{ count }}</span>
    </div>
    <div v-if="segments.length" class="bar" aria-hidden="true" data-test="day-review-bar">
      <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -- hover only lights the same task elsewhere; nothing happens that the list does not already say -->
      <span
        v-for="seg in segments"
        :key="seg.id"
        class="seg"
        data-test="day-review-seg"
        :class="{
          active: seg.id === highlighted,
          dim: highlighted !== null && seg.id !== highlighted,
        }"
        :title="seg.label"
        :style="{ flexGrow: seg.grow, background: seg.color }"
        @mouseenter="emit('hover', seg.id)"
        @mouseleave="emit('hover', null)"
      />
    </div>
  </div>
</template>

<style scoped>
.day-total {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: 0 var(--space-1) var(--space-2);
}
.figures {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
}
.time {
  font-size: 1.75rem;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
}
.count {
  color: var(--text-muted);
  font-size: 0.8rem;
  white-space: nowrap;
}
.bar {
  display: flex;
  gap: 2px;
  height: 10px;
  border-radius: 5px;
  overflow: hidden;
}
/* a task of a few minutes still shows as a sliver */
.seg {
  flex: 1 1 0;
  min-width: 3px;
  transition: opacity 0.12s;
}
.seg.dim {
  opacity: 0.35;
}
</style>
