<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { readWholeNumber } from '@/utils/manualEntry'

// A time typed as two labeled numbers, hours and minutes, for people who would
// rather not type "1h 30m". The owner reads them with readWholeNumber too.
const props = defineProps<{
  legend: string
  hoursLabel: string
  minutesLabel: string
  maxHours: number
  /** prefix for the data-test names of the two inputs */
  name: string
  autofocus?: boolean
}>()
const hours = defineModel<number | string>('hours', { required: true })
const minutes = defineModel<number | string>('minutes', { required: true })

const hoursField = ref<HTMLInputElement | null>(null)
onMounted(() => {
  if (props.autofocus) hoursField.value?.focus()
})

const invalid = computed(
  () =>
    readWholeNumber(hours.value, props.maxHours) === null ||
    readWholeNumber(minutes.value, 59) === null,
)
</script>

<template>
  <fieldset class="hm">
    <legend class="lbl">{{ legend }}</legend>
    <label class="field">
      <input
        ref="hoursField"
        v-model="hours"
        type="number"
        inputmode="numeric"
        min="0"
        :max="maxHours"
        step="1"
        :aria-invalid="invalid"
        :data-test="`${name}-hours`"
      />
      <span class="unit">{{ hoursLabel }}</span>
    </label>
    <label class="field">
      <input
        v-model="minutes"
        type="number"
        inputmode="numeric"
        min="0"
        max="59"
        step="1"
        :aria-invalid="invalid"
        :data-test="`${name}-minutes`"
      />
      <span class="unit">{{ minutesLabel }}</span>
    </label>
    <p v-if="invalid" class="problem" role="alert" :data-test="`${name}-invalid`">
      {{ $t('calendar.invalidNumber', { maxHours }) }}
    </p>
  </fieldset>
</template>

<style scoped>
.hm {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: var(--space-1) var(--space-2);
  margin: 0;
  padding: 0;
  border: none;
  min-width: 0;
}
.lbl {
  grid-column: 1 / -1;
  padding: 0;
  margin-bottom: var(--space-1);
  font-size: 0.78rem;
  color: var(--text-muted);
}
.field {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.field input {
  width: 100%;
  min-width: 0;
  font-variant-numeric: tabular-nums;
}
.unit {
  font-size: 0.78rem;
  color: var(--text-muted);
}
.problem {
  grid-column: 1 / -1;
  margin: 0;
  color: var(--danger);
  font-size: 0.8rem;
}
</style>
