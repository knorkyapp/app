<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useFormat } from '@/composables/useFormat'
import {
  DEFAULT_MAX_MS,
  readDuration,
  toWholeMinutes,
  type DurationProblem,
} from '@/utils/durationInput'
import BaseButton from '@/components/ui/BaseButton.vue'

// One free-text field for worked time, on every device (docs/duration-input.md).
// v-model holds whole minutes, in ms, or null while the text is empty or not a
// duration; the owner refuses to save on null. What the text is read as shows
// beside it while typing; leaving the field rewrites it the way the app shows
// durations everywhere.
const props = withDefaults(
  defineProps<{
    modelValue: number | null
    label: string
    allowZero?: boolean
    maxMs?: number
    disabled?: boolean
    autofocus?: boolean
  }>(),
  { allowZero: true, maxMs: DEFAULT_MAX_MS, disabled: false },
)
const emit = defineEmits<{ 'update:modelValue': [ms: number | null] }>()

const { t } = useI18n()
const fmt = useFormat()
const id = useId()
const STEP = 15 * 60_000
const CHIPS = [15, 30, 60].map((min) => min * 60_000)

const text = ref(props.modelValue === null ? '' : fmt.duration(props.modelValue))
const focused = ref(false)
// typed into since the field got the cursor: only then does an outside value
// wait, so a field focused as its dialog opens still shows what loads into it
const typing = ref(false)
const touched = ref(false) // errors wait until the user leaves the field or presses Enter
const fullKeyboard = ref(false) // the number keypad on a phone has no ":" or "h"
const field = ref<HTMLInputElement | null>(null)
onMounted(() => {
  if (props.autofocus) field.value?.focus()
})

type Reading = { ms: number | null; problem: DurationProblem | 'zero' | null }
const reading = computed<Reading>(() => {
  const r = readDuration(text.value, { maxMs: props.maxMs })
  if (r.kind === 'empty') return { ms: null, problem: null }
  if (r.kind === 'invalid') return { ms: null, problem: r.problem }
  const ms = toWholeMinutes(r.ms)
  return ms === 0 && !props.allowZero ? { ms: null, problem: 'zero' } : { ms, problem: null }
})
watch(
  () => reading.value.ms,
  (ms) => {
    if (ms !== props.modelValue) emit('update:modelValue', ms)
  },
)
// set from outside (the owner loaded or reset it): show it, unless the user is typing
watch(
  () => props.modelValue,
  (ms) => {
    if (typing.value || ms === reading.value.ms) return
    text.value = ms === null ? '' : fmt.duration(ms)
  },
)

/** "1 h 30 min": what the text was read as, in words. */
function spoken(ms: number): string {
  const total = Math.round(ms / 60_000)
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h && m) return t('durationInput.hoursMinutes', { h, m })
  return h ? t('durationInput.hours', { h }) : t('durationInput.minutes', { m })
}
const understood = computed(() =>
  focused.value && reading.value.ms !== null ? `= ${spoken(reading.value.ms)}` : '',
)
const error = computed(() => {
  const problem = reading.value.problem
  if (!touched.value || !problem) return ''
  return t(`durationInput.problem.${problem}`, { max: fmt.duration(props.maxMs) })
})

function show(ms: number) {
  text.value = fmt.duration(ms)
}
/** Leaving the field, or Enter: rewrite what was read in the app's own format. */
function settle() {
  touched.value = true
  if (reading.value.ms !== null) show(reading.value.ms)
}
function onBlur() {
  focused.value = false
  typing.value = false
  settle()
}
function onEnter(e: KeyboardEvent) {
  settle()
  if (reading.value.problem) e.preventDefault() // keeps a form from saving it
}
function step(e: KeyboardEvent, direction: 1 | -1) {
  e.preventDefault()
  const by = (e.shiftKey ? 4 * STEP : STEP) * direction
  show(Math.min(props.maxMs, Math.max(0, (reading.value.ms ?? 0) + by)))
}
function add(ms: number) {
  show(Math.min(props.maxMs, (reading.value.ms ?? 0) + ms))
  touched.value = true
}
async function switchKeyboard() {
  fullKeyboard.value = !fullKeyboard.value
  await nextTick()
  field.value?.focus() // a phone swaps its keyboard for a field it focuses anew
}
function clear() {
  text.value = ''
  touched.value = false
}
</script>

<template>
  <div class="duration-input">
    <label :for="id" class="lbl">{{ label }}</label>
    <div class="row">
      <input
        :id="id"
        ref="field"
        v-model="text"
        type="text"
        :inputmode="fullKeyboard ? 'text' : 'decimal'"
        autocomplete="off"
        spellcheck="false"
        :disabled="disabled"
        :placeholder="fmt.duration(90 * 60_000)"
        :aria-invalid="!!error"
        :aria-describedby="`${id}-hint ${id}-said`"
        :class="{ invalid: !!error }"
        data-test="duration-field"
        @focus="focused = true"
        @input="typing = true"
        @blur="onBlur"
        @keydown.enter="onEnter"
        @keydown.up="step($event, 1)"
        @keydown.down="step($event, -1)"
      />
      <BaseButton
        variant="plain"
        class="keyboard"
        :aria-label="fullKeyboard ? $t('durationInput.keypad') : $t('durationInput.keyboard')"
        :disabled="disabled"
        data-test="duration-keyboard"
        @click="switchKeyboard"
      >
        {{ fullKeyboard ? '123' : 'ABC' }}
      </BaseButton>
      <span :id="`${id}-said`" class="said" aria-live="polite" data-test="duration-said">
        {{ understood }}
      </span>
    </div>
    <p v-if="error" :id="`${id}-hint`" class="error" data-test="duration-error">{{ error }}</p>
    <p v-else :id="`${id}-hint`" class="hint">{{ $t('durationInput.hint') }}</p>
    <div class="chips">
      <BaseButton
        v-for="ms in CHIPS"
        :key="ms"
        variant="plain"
        class="chip"
        :disabled="disabled"
        data-test="duration-chip"
        @click="add(ms)"
      >
        +{{ spoken(ms) }}
      </BaseButton>
      <BaseButton
        variant="plain"
        class="chip"
        :disabled="disabled"
        data-test="duration-clear"
        @click="clear"
      >
        {{ $t('durationInput.clear') }}
      </BaseButton>
    </div>
  </div>
</template>

<style scoped>
.duration-input {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}
.lbl {
  font-size: 0.78rem;
  color: var(--text-muted);
}
.row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.row input {
  flex: 0 1 9rem;
  min-width: 0;
  font-variant-numeric: tabular-nums;
}
.row input.invalid {
  border-color: var(--danger);
}
.said {
  min-width: 0;
  font-size: 0.85rem;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.hint,
.error {
  margin: 0;
  font-size: 0.78rem;
}
.hint {
  color: var(--text-muted);
}
.error {
  color: var(--danger);
}
/* The keypad switch and the quick-add chips are for touch: a keyboard has ":"
   and "h" already, and the arrow keys step the value. */
.keyboard,
.chips {
  display: none;
}
@media (pointer: coarse) {
  .keyboard {
    display: inline-flex;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  .keyboard,
  .chip {
    min-width: 44px;
    min-height: 44px;
    align-items: center;
    justify-content: center;
    padding: 0 var(--space-3);
    border: 1px solid var(--border);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: var(--text);
    font: inherit;
    font-variant-numeric: tabular-nums;
  }
}
</style>
