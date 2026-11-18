<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Minus, Plus } from '@lucide/vue'
import { useFormat } from '@/composables/useFormat'
import BaseButton from '@/components/ui/BaseButton.vue'

// A duration on a slider, in 5-minute steps, with a button either side that
// goes to the 5-minute mark below or above. It shares its v-model (ms, or
// null while the text field beside it holds no duration) with that field.
const props = defineProps<{
  /** Where the track ends, in ms; the knob can go no further. */
  trackMs: number
  /** The largest time the buttons step up to, in ms; may lie past the track. */
  limitMs: number
  label: string
}>()
const ms = defineModel<number | null>({ required: true })

const STEP_MS = 5 * 60_000
const fmt = useFormat()
const { t } = useI18n()

// an empty field puts the knob at the start
const knob = computed(() => ms.value ?? STEP_MS)
const valueText = computed(() =>
  ms.value === null ? t('goal.dayTimeEmpty') : fmt.duration(ms.value),
)
const canLess = computed(() => ms.value !== null && ms.value > STEP_MS)
const canMore = computed(() => (ms.value ?? 0) < props.limitMs)

function set(next: number) {
  ms.value = Math.min(props.limitMs, Math.max(STEP_MS, next))
}

/**
 * The control takes the focus before the value changes. The text field
 * beside it shows a new value only once it has lost the focus, and Safari
 * (and the macOS app's web view) gives none to a clicked button.
 */
function claimFocus(e: Event) {
  ;(e.currentTarget as HTMLElement).focus()
}

// from an odd time, to the nearest mark in that direction: 1h 33m → 1h 35m
function less(e: Event) {
  claimFocus(e)
  set(Math.ceil((ms.value ?? 0) / STEP_MS) * STEP_MS - STEP_MS)
}
function more(e: Event) {
  claimFocus(e)
  set(Math.floor((ms.value ?? 0) / STEP_MS) * STEP_MS + STEP_MS)
}
function onInput(e: Event) {
  claimFocus(e)
  set(Number((e.target as HTMLInputElement).value))
}
</script>

<template>
  <div class="step-slider" data-test="day-time-slider">
    <BaseButton
      class="step"
      :aria-label="$t('goal.dayTimeLess')"
      :title="$t('goal.dayTimeLess')"
      :disabled="!canLess"
      data-test="day-time-less"
      @click="less"
    >
      <Minus :size="14" />
    </BaseButton>
    <input
      type="range"
      :min="STEP_MS"
      :max="trackMs"
      :step="STEP_MS"
      :value="knob"
      :aria-label="label"
      :aria-valuetext="valueText"
      data-test="day-time-range"
      @input="onInput"
    />
    <BaseButton
      class="step"
      :aria-label="$t('goal.dayTimeMore')"
      :title="$t('goal.dayTimeMore')"
      :disabled="!canMore"
      data-test="day-time-more"
      @click="more"
    >
      <Plus :size="14" />
    </BaseButton>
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
/* round icon buttons (no radius token is round), a thumb's size on touch */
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
@media (pointer: coarse) {
  .step {
    width: 44px;
    height: 44px;
  }
}
</style>
