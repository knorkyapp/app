<script setup lang="ts">
import { computed } from 'vue'
import { ChevronRight } from '@lucide/vue'
import { useFormat } from '@/composables/useFormat'
import type { WeekNode, DayNode } from '@/utils/activityTree'
import DayRow from './DayRow.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

const props = defineProps<{
  week: WeekNode
  isOpen: (key: string) => boolean
  toggle: (key: string) => void
  onDayClick: (day: DayNode) => void
}>()

const fmt = useFormat()
const open = computed(() => props.isOpen(props.week.key))
</script>

<template>
  <div class="week-group">
    <BaseButton
      variant="plain"
      class="row header"
      :class="{ open }"
      :aria-expanded="open"
      data-test="week-header"
      @click="toggle(week.key)"
    >
      <ChevronRight class="chevron" :size="14" />
      <span class="label">{{ $t('dashboard.weekNumber', { n: week.isoWeek }) }}</span>
      <span class="total">{{ fmt.duration(week.ms) }}</span>
    </BaseButton>
    <div v-if="open" class="days">
      <DayRow v-for="day in week.days" :key="day.key" :day="day" :on-day-click="onDayClick" />
    </div>
  </div>
</template>

<style scoped>
.week-group {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  background: var(--surface-hover);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  padding: var(--space-2);
}
.row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-1) var(--space-2);
  background: none;
  border: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  border-radius: var(--radius-sm, 4px);
}
.row:hover {
  background: color-mix(in srgb, var(--text) 6%, transparent);
}
.label {
  font-weight: 600;
}
.chevron {
  color: var(--text-muted);
  flex: none;
  transition: transform 0.12s ease;
}
.header.open .chevron {
  transform: rotate(90deg);
}
.total {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
}
.days {
  display: flex;
  flex-direction: column;
}
</style>
