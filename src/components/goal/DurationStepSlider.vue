<script setup lang="ts">
import { computed } from 'vue'
import { Minus, Plus } from '@lucide/vue'
import { useFormat } from '@/composables/useFormat'

// A duration on a slider, in 5-minute steps, with a button either side that
// takes 5 minutes off or adds them. It shares its v-model (ms, or null while
// the text field beside it holds no duration) with that field.
const props = defineProps<{
  /** The slider's far end, in ms. */
  maxMs: number
  label: string
}>()
const ms = defineModel<number | null>({ required: true })

const STEP_MS = 5 * 60_000
const fmt = useFormat()

// an empty field puts the knob at the start; moving it fills the field
const value = computed(() => ms.value ?? STEP_MS)
const valueText = computed(() => fmt.duration(value.value))

function set(next: number) {
  // onto the 5-minute grid, so "1h 33m" steps to 1h 35m, not 1h 38m
  const snapped = Math.round(next / STEP_MS) * STEP_MS
  ms.value = Math.min(props.maxMs, Math.max(STEP_MS, snapped))
}

function onInput(e: Event) {
  set(Number((e.target as HTMLInputElement).value))
}
</script>

<template>
  <div class="step-slider" data-test="day-time-slider">
    <button
      type="button"
      class="secondary step"
      :aria-label="$t('goal.dayTimeLess')"
      :title="$t('goal.dayTimeLess')"
      :disabled="value <= STEP_MS"
      data-test="day-time-less"
      @click="set(value - STEP_MS)"
    >
      <Minus :size="14" />
    </button>
    <input
      type="range"
      :min="STEP_MS"
      :max="maxMs"
      :step="STEP_MS"
      :value="value"
      :aria-label="label"
      :aria-valuetext="valueText"
      data-test="day-time-range"
      @input="onInput"
    />
    <button
      type="button"
      class="secondary step"
      :aria-label="$t('goal.dayTimeMore')"
      :title="$t('goal.dayTimeMore')"
      :disabled="value >= maxMs"
      data-test="day-time-more"
      @click="set(value + STEP_MS)"
    >
      <Plus :size="14" />
    </button>
  </div>
</template>

<style scoped>
.step-slider {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.step-slider input {
  flex: 1;
  min-width: 0;
  accent-color: var(--primary);
}
/* round icon buttons, big enough for a thumb */
.step {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 32px;
  height: 32px;
  padding: 0;
  border-radius: 999px;
}
</style>
