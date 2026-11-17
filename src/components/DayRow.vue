<script setup lang="ts">
import { computed } from 'vue'
import { useSettingsStore } from '@/stores/settings'
import { useFormat } from '@/composables/useFormat'
import type { DayNode } from '@/utils/activityTree'
import BaseButton from '@/components/ui/BaseButton.vue'

const props = defineProps<{ day: DayNode; onDayClick: (day: DayNode) => void }>()
const settings = useSettingsStore()
const fmt = useFormat()

const label = computed(() => {
  const d = new Date(props.day.date + 'T00:00')
  const weekday = new Intl.DateTimeFormat(settings.locale, { weekday: 'short' }).format(d)
  return `${weekday} ${d.getDate()}`
})
</script>

<template>
  <BaseButton variant="plain" class="day-row" data-test="day-row" @click="onDayClick(day)">
    <span class="label">{{ label }}</span>
    <span class="total" data-test="day-total">{{ fmt.duration(day.ms) }}</span>
  </BaseButton>
</template>

<style scoped>
.day-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  padding: var(--space-1) var(--space-2);
  background: none;
  border: none;
  border-radius: var(--radius-sm, 4px);
  color: var(--text-muted);
  font: inherit;
  font-weight: 400;
  text-align: left;
  cursor: pointer;
}
.day-row:hover {
  background: color-mix(in srgb, var(--text) 6%, transparent);
}
.label {
  font-size: 0.85rem;
}
.total {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
  color: var(--text);
}
</style>
