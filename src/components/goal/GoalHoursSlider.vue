<script setup lang="ts">
import { computed } from 'vue'
import { useFormat } from '@/composables/useFormat'

// The month plan's "what if" target: a monthly figure in whole hours, only
// for this look at the plan. Nothing here is saved.
const props = defineProps<{ max: number }>()
const hours = defineModel<number>({ required: true })

const fmt = useFormat()
const shown = computed(() => fmt.duration(hours.value * 3_600_000, { dropZeroMinutes: true }))

function onInput(e: Event) {
  hours.value = Number((e.target as HTMLInputElement).value)
}
</script>

<template>
  <label class="hours-slider" data-test="goal-custom">
    <span class="hours-label">{{ $t('goal.customHours') }}</span>
    <input
      type="range"
      min="1"
      :max="props.max"
      step="1"
      :value="hours"
      :aria-valuetext="shown"
      data-test="goal-custom-slider"
      @input="onInput"
    />
    <span class="hours-value" data-test="goal-custom-value">{{ shown }}</span>
  </label>
</template>

<style scoped>
.hours-slider {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: 0.68rem;
  color: var(--text-muted);
}
.hours-slider input {
  flex: 1;
  min-width: 0;
  accent-color: var(--primary);
}
/* fixed width, so the bar does not jump as the figure grows a digit */
.hours-value {
  min-width: 3.5em;
  text-align: right;
  font-weight: 600;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}
</style>
