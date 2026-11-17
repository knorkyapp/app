<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { formatHoursMinutesSeconds, parseDurationInput } from '@/utils/duration'
import { useFormat } from '@/composables/useFormat'
import BaseButton from '@/components/ui/BaseButton.vue'

// A duration that turns into a text field when clicked. Enter (or clicking
// away) commits, Escape cancels. The owner does the storing.
const props = defineProps<{ ms: number; strong?: boolean; title?: string }>()
const emit = defineEmits<{ save: [ms: number] }>()

const fmt = useFormat()
const editing = ref(false)
const draft = ref('')
const invalid = ref(false)
const field = ref<HTMLInputElement | null>(null)
// Escape unmounts the field, which fires blur — this keeps that blur silent.
let cancelled = false

async function begin() {
  draft.value = formatHoursMinutesSeconds(props.ms)
  invalid.value = false
  cancelled = false
  editing.value = true
  await nextTick()
  field.value?.select()
}

function cancel() {
  cancelled = true
  editing.value = false
}

/** `fromBlur`: the user left the field, so unreadable text is dropped instead
 *  of holding focus hostage. */
function commit(fromBlur = false) {
  if (cancelled) return
  const ms = parseDurationInput(draft.value)
  if (ms === null) {
    if (fromBlur) return cancel()
    invalid.value = true
    field.value?.select()
    return
  }
  cancelled = true // the blur that follows must not commit a second time
  editing.value = false
  if (Math.round(ms) !== Math.round(props.ms)) emit('save', ms)
}
</script>

<template>
  <input
    v-if="editing"
    ref="field"
    v-model="draft"
    class="entry-dur dur-input"
    :class="{ invalid }"
    data-test="duration-input"
    type="text"
    inputmode="text"
    :aria-label="title"
    @keyup.enter="commit()"
    @keydown.esc.stop.prevent="cancel"
    @blur="commit(true)"
  />
  <BaseButton
    v-else
    variant="plain"
    class="entry-dur dur-button"
    :class="{ strong }"
    :title="title"
    data-test="duration-edit"
    @click="begin"
  >
    {{ fmt.duration(ms, { seconds: true }) }}
  </BaseButton>
</template>

<style scoped>
/* reads as text until hovered — the list stays a list, not a form */
.dur-button {
  flex: none;
  padding: 0 var(--space-1);
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: transparent;
  font: inherit;
  font-variant-numeric: tabular-nums;
  color: inherit;
  cursor: text;
}
.dur-button:hover {
  background: var(--surface-hover);
  border-color: var(--border);
}
.dur-input {
  flex: none;
  width: 8.5ch;
  padding: 0 var(--space-1);
  font: inherit;
  font-variant-numeric: tabular-nums;
  text-align: right;
}
.dur-input.invalid {
  border-color: var(--danger);
}
</style>
