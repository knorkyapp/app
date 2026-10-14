<script setup lang="ts">
import { computed, reactive, watch } from 'vue'
import { buildActivityTree, type DayNode } from '@/utils/activityTree'
import { useFormat } from '@/composables/useFormat'
import MonthGroup from './MonthGroup.vue'
import { clockNow } from '@/utils/clock'

const props = defineProps<{
  daily: Map<string, number>
  onDayClick: (day: DayNode) => void
  onMonthReport: (monthKey: string) => void
}>()

const fmt = useFormat()
const tree = computed(() => buildActivityTree(props.daily, fmt.weekStart.value))

// Months are collapsed by default (the current month is seeded open below).
const openMonths = reactive(new Set<string>())
const isMonthOpen = (key: string): boolean => openMonths.has(key)
const toggleMonth = (key: string): void => {
  if (openMonths.has(key)) openMonths.delete(key)
  else openMonths.add(key)
}

// Weeks are OPEN by default; we only track the ones the user collapses.
const closedWeeks = reactive(new Set<string>())
const isWeekOpen = (key: string): boolean => !closedWeeks.has(key)
const toggleWeek = (key: string): void => {
  if (closedWeeks.has(key)) closedWeeks.delete(key)
  else closedWeeks.add(key)
}

// Seed once: if the newest month is the current calendar month, open it.
let seeded = false
watch(
  tree,
  (months) => {
    if (seeded || months.length === 0) return
    seeded = true
    const now = new Date(clockNow())
    const currentKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
    if (months[0].key === currentKey) openMonths.add(months[0].key)
  },
  { immediate: true },
)
</script>

<template>
  <div v-if="tree.length" class="activity-breakdown" data-test="activity-breakdown">
    <MonthGroup
      v-for="month in tree"
      :key="month.key"
      :month="month"
      :is-open="isMonthOpen"
      :toggle="toggleMonth"
      :is-week-open="isWeekOpen"
      :toggle-week="toggleWeek"
      :on-day-click="onDayClick"
      :on-month-report="onMonthReport"
    />
  </div>
</template>

<style scoped>
.activity-breakdown {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
</style>
