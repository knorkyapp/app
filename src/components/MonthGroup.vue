<script setup lang="ts">
import { computed } from 'vue'
import { ChevronRight, Table } from '@lucide/vue'
import { useSettingsStore } from '@/stores/settings'
import { useFormat } from '@/composables/useFormat'
import type { MonthNode, DayNode } from '@/utils/activityTree'
import WeekGroup from './WeekGroup.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

const props = defineProps<{
  month: MonthNode
  isOpen: (key: string) => boolean
  toggle: (key: string) => void
  isWeekOpen: (key: string) => boolean
  toggleWeek: (key: string) => void
  onDayClick: (day: DayNode) => void
  onMonthReport: (monthKey: string) => void
}>()
const settings = useSettingsStore()
const fmt = useFormat()

const open = computed(() => props.isOpen(props.month.key))
const label = computed(() =>
  new Intl.DateTimeFormat(settings.locale, { month: 'long', year: 'numeric' }).format(
    new Date(props.month.year, props.month.month, 1),
  ),
)
</script>

<template>
  <div class="month-group">
    <div class="header" :class="{ open }">
      <BaseButton
        variant="plain"
        class="row toggle"
        :aria-expanded="open"
        data-test="month-header"
        @click="toggle(month.key)"
      >
        <ChevronRight class="chevron" :size="16" />
        <span class="label">{{ label }}</span>
        <span class="total">{{ fmt.duration(month.ms) }}</span>
      </BaseButton>
      <BaseButton
        variant="plain"
        class="report-btn"
        :title="$t('dashboard.monthReport')"
        :aria-label="$t('dashboard.monthReport')"
        data-test="month-report"
        @click="onMonthReport(month.key)"
      >
        <Table :size="15" />
      </BaseButton>
    </div>
    <div v-if="open" class="weeks">
      <WeekGroup
        v-for="week in month.weeks"
        :key="week.key"
        :week="week"
        :is-open="isWeekOpen"
        :toggle="toggleWeek"
        :on-day-click="onDayClick"
      />
    </div>
  </div>
</template>

<style scoped>
.header {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}
.row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex: 1 1 auto;
  min-width: 0;
  padding: var(--space-2) var(--space-3);
  background: none;
  border: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  border-radius: var(--radius-sm, 4px);
}
.row:hover {
  background: color-mix(in srgb, var(--text) 5%, transparent);
}
.report-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
  background: none;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  color: var(--text-muted);
  cursor: pointer;
}
.report-btn:hover {
  background: var(--surface-hover);
  color: var(--text);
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
}
.weeks {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3) var(--space-3);
}
</style>
