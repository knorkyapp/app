<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Smile, Check, Plus, Trash2 } from '@lucide/vue'
import type { Client, NewClientGoal, TaxType } from '@/domain/types'
import { TAX_TYPES } from '@/domain/types'
import { isTauri } from '@/storage'
import { weeklyTargetMinutes } from '@/utils/workGoal'
import { useFormat } from '@/composables/useFormat'
import LexwareContactPicker from '@/components/settings/LexwareContactPicker.vue'

export interface ClientFormPayload {
  name: string
  color: string
  icon: string
  hourlyRateCents: number | null
  currency: string
  goals: NewClientGoal[]
  lexwareContactId: string | null
  taxType: TaxType
  taxRatePercentage: number
}

const props = defineProps<{ initial?: Client | null }>()
const emit = defineEmits<{
  submit: [ClientFormPayload]
  cancel: []
  'can-save': [boolean]
}>()

const fmt = useFormat()

const PRESETS = [
  '#3257e8',
  '#1f9d57',
  '#d23b3b',
  '#e8a13c',
  '#8b5cf6',
  '#0ea5e9',
  '#ec4899',
  '#64748b',
]
const name = ref(props.initial?.name ?? '')
const icon = ref(props.initial?.icon ?? '')
const color = ref(props.initial?.color ?? PRESETS[0])
const rate = ref<number | null>(
  props.initial?.hourlyRateCents != null ? props.initial.hourlyRateCents / 100 : null,
)
const currency = ref(props.initial?.currency ?? 'EUR')
const lexwareContactId = ref<string | null>(props.initial?.lexwareContactId ?? null)
// Only known after a pick; on load the picker shows the raw id, which is still
// better than pretending nothing is linked.
const lexwareContactLabel = ref<string | null>(null)
const taxType = ref<TaxType>(props.initial?.taxType ?? 'net')
const DEFAULT_TAX_RATE = 19
// `v-model.number` hands back '' for a cleared or non-numeric field, so the
// bound value is not always a number however this is typed.
const taxRatePercentage = ref<number | string>(props.initial?.taxRatePercentage ?? DEFAULT_TAX_RATE)

const vFocus = { mounted: (el: HTMLInputElement) => el.focus() }
const desktop = isTauri()
const iconInput = ref<HTMLInputElement | null>(null)

// normalized field values (what actually gets persisted)
const trimmedName = computed(() => name.value.trim())
const normIcon = computed(() => icon.value.trim().slice(0, 8))
const normCurrency = computed(() => currency.value.trim().toUpperCase() || 'EUR')
const normCents = computed(() =>
  rate.value != null && Number.isFinite(rate.value) && rate.value > 0
    ? Math.round(rate.value * 100)
    : null,
)
/**
 * A cleared VAT field is not a change to 0% — reading it that way would quietly
 * strip the tax off the next invoice. It is simply no answer, so the field
 * falls back to the value it started at, and the whole save goes through
 * instead of being rejected by the schema with nothing on screen to say so.
 */
const normTaxRate = computed(() => {
  const value = taxRatePercentage.value
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return props.initial?.taxRatePercentage ?? DEFAULT_TAX_RATE
  }
  return Math.min(100, Math.max(0, value))
})

const ratePreview = computed(() => {
  if (normCents.value == null) return ''
  return `${rate.value} ${normCurrency.value} / h`
})

/** One editable row. Hours, because that is the unit the user thinks in. */
interface GoalRow {
  key: number
  /** Absent until the row is saved — a row the user just added has no id yet. */
  id?: string
  label: string
  hours: number | null
}

const MAX_GOALS = 6
let nextGoalKey = 0
const goalRows = ref<GoalRow[]>(
  (props.initial?.goals ?? []).map((g) => ({
    key: nextGoalKey++,
    id: g.id,
    label: g.label,
    hours: g.minutes / 60,
  })),
)

function addGoal() {
  if (goalRows.value.length >= MAX_GOALS) return
  goalRows.value = [...goalRows.value, { key: nextGoalKey++, label: '', hours: null }]
}
function removeGoal(key: number) {
  goalRows.value = goalRows.value.filter((r) => r.key !== key)
}

const toMinutes = (hours: number | null): number | null =>
  hours != null && Number.isFinite(hours) && hours > 0 ? Math.round(hours * 60) : null

/** Rows without a usable number are not goals; an empty row is how you cancel one. */
const normGoals = computed<NewClientGoal[]>(() =>
  goalRows.value
    .map((r) => ({
      ...(r.id ? { id: r.id } : {}),
      label: r.label.trim(),
      minutes: toMinutes(r.hours),
    }))
    .filter((g): g is NewClientGoal => g.minutes != null),
)

/**
 * A row the user just added carries no id until the save comes back with one.
 * `goalRows` is built once, while `initial` is replaced whenever the store
 * reloads, and the edit page deliberately stays put after a save. Without this,
 * the next save in the same session would send that goal back with no id; the
 * repository would read it as brand new, tombstone the row it created a moment
 * ago and insert a fresh one, so every save would churn the goal's identity.
 *
 * Ids are adopted onto id-less rows rather than the rows being rebuilt from
 * `initial`: a store reload can come from anywhere in the app, and rebuilding
 * then would throw away an edit in progress. `minutes` is the key because it is
 * unique within one client's list; `goalsValid` below refuses a save in which
 * two goals share a threshold.
 */
watch(
  () => props.initial?.goals,
  (goals) => {
    if (!goals?.length) return
    const claimed = new Set(goalRows.value.map((r) => r.id).filter(Boolean))
    goalRows.value = goalRows.value.map((row) => {
      if (row.id) return row
      const minutes = toMinutes(row.hours)
      const match = goals.find((g) => g.minutes === minutes && !claimed.has(g.id))
      if (!match) return row
      claimed.add(match.id)
      return { ...row, id: match.id }
    })
  },
)

// Two goals at one threshold draw two markers on the same pixel and two
// identical lines — valid-looking input, visibly broken output.
const goalsValid = computed(() => {
  const mins = normGoals.value.map((g) => g.minutes)
  return new Set(mins).size === mins.length
})

const weeklyPreview = computed(() =>
  normGoals.value.map((g) => fmt.duration(weeklyTargetMinutes(g.minutes) * 60_000)).join(' · '),
)

// Enable saving only when there's something worth saving: a name is required,
// and for an existing client at least one field must differ from the saved value.
const canSave = computed(() => {
  if (trimmedName.value === '') return false
  if (!goalsValid.value) return false
  const init = props.initial
  if (!init) return true // create: a name is enough
  return (
    trimmedName.value !== init.name ||
    color.value !== init.color ||
    normIcon.value !== init.icon ||
    normCents.value !== init.hourlyRateCents ||
    normCurrency.value !== init.currency ||
    lexwareContactId.value !== init.lexwareContactId ||
    taxType.value !== init.taxType ||
    normTaxRate.value !== init.taxRatePercentage ||
    JSON.stringify(normGoals.value.map(({ label, minutes }) => ({ label, minutes }))) !==
      JSON.stringify((init.goals ?? []).map((g) => ({ label: g.label, minutes: g.minutes })))
    // the id is deliberately out of this comparison: it answers "has the user
    // changed anything?", and carrying an unchanged goal's id back is not a change
  )
})
watch(canSave, (v) => emit('can-save', v), { immediate: true })

async function openEmojiPicker() {
  iconInput.value?.focus()
  if (!desktop) return
  const { invoke } = await import('@tauri-apps/api/core')
  invoke('open_emoji_picker').catch(() => {})
}

function submit() {
  if (!canSave.value) return
  emit('submit', {
    name: trimmedName.value,
    color: color.value,
    icon: normIcon.value,
    hourlyRateCents: normCents.value,
    currency: normCurrency.value,
    goals: normGoals.value,
    lexwareContactId: lexwareContactId.value,
    taxType: taxType.value,
    taxRatePercentage: normTaxRate.value,
  })
}

defineExpose({ submit })
</script>

<template>
  <form class="cform" @submit.prevent="submit">
    <!-- live identity preview — driven by the chosen color -->
    <div class="preview" :style="{ '--c': color }">
      <span class="preview-dot" :style="{ background: color }">{{ icon || '·' }}</span>
      <div class="preview-text">
        <span class="preview-name" :class="{ empty: !name }">
          {{ name || $t('client.namePlaceholder') }}
        </span>
        <span v-if="ratePreview" class="preview-sub">{{ ratePreview }}</span>
      </div>
    </div>

    <!-- name + icon -->
    <label class="field">
      <span class="lbl">{{ $t('client.name') }}</span>
      <div class="name-row">
        <input
          ref="iconInput"
          v-model="icon"
          class="icon-input"
          data-test="client-icon-input"
          :aria-label="$t('client.icon')"
        />
        <button
          v-if="desktop"
          type="button"
          class="emoji-btn"
          data-test="emoji-pick"
          :title="$t('client.iconHint')"
          @click="openEmojiPicker"
        >
          <Smile :size="18" />
        </button>
        <input
          v-model="name"
          v-focus
          data-test="client-name-input"
          :placeholder="$t('client.namePlaceholder')"
          @keyup.escape="emit('cancel')"
        />
      </div>
    </label>

    <!-- color -->
    <div class="field">
      <span class="lbl">{{ $t('client.color') }}</span>
      <div class="swatches">
        <button
          v-for="c in PRESETS"
          :key="c"
          type="button"
          class="swatch-btn"
          :class="{ sel: color === c }"
          :style="{ background: c }"
          :data-test="`color-${c}`"
          :aria-label="`Color ${c}`"
          :aria-pressed="color === c"
          @click="color = c"
        >
          <Check v-if="color === c" :size="16" :stroke-width="3" class="swatch-check" />
        </button>
      </div>
    </div>

    <!-- billing -->
    <div class="two">
      <label class="field grow">
        <span class="lbl">{{ $t('client.hourlyRate') }}</span>
        <input
          v-model.number="rate"
          data-test="client-rate-input"
          type="number"
          min="0"
          step="0.01"
          placeholder="0.00"
        />
      </label>
      <label class="field cur">
        <span class="lbl">{{ $t('client.currency') }}</span>
        <input v-model="currency" data-test="client-currency-input" maxlength="3" />
      </label>
    </div>

    <!-- invoicing -->
    <div class="two">
      <label class="field grow">
        <span class="lbl">{{ $t('invoice.taxType') }}</span>
        <select v-model="taxType" data-test="client-tax-type">
          <option v-for="type in TAX_TYPES" :key="type" :value="type">
            {{ $t(`invoice.taxTypes.${type}`) }}
          </option>
        </select>
      </label>

      <!-- A vat-free client bills at 0% by definition; showing an editable
           percentage there would offer a choice that does not exist. -->
      <label v-if="taxType !== 'vatfree'" class="field cur">
        <span class="lbl">{{ $t('invoice.taxRate') }}</span>
        <input
          v-model.number="taxRatePercentage"
          data-test="client-tax-rate"
          type="number"
          min="0"
          max="100"
          step="0.1"
        />
      </label>
    </div>

    <div class="field">
      <span class="lbl">{{ $t('invoice.lexwareContact') }}</span>
      <LexwareContactPicker
        v-model="lexwareContactId"
        :linked-label="lexwareContactLabel"
        @picked="(label) => (lexwareContactLabel = label)"
      />
    </div>

    <!-- work-time goals -->
    <div class="field">
      <span class="lbl">{{ $t('client.goalSection') }}</span>
      <div v-for="row in goalRows" :key="row.key" class="goal-row">
        <input
          v-model="row.label"
          data-test="goal-label-input"
          type="text"
          maxlength="40"
          :placeholder="$t('client.goalNamePlaceholder')"
          :aria-label="$t('client.goalNamePlaceholder')"
        />
        <input
          v-model.number="row.hours"
          data-test="goal-hours-input"
          type="number"
          min="0"
          step="0.5"
          placeholder="0"
          :aria-label="$t('client.goalHours')"
        />
        <span class="goal-unit">{{ $t('client.goalHours') }}</span>
        <button
          type="button"
          class="quiet goal-remove"
          data-test="goal-remove"
          :title="$t('client.goalRemove')"
          :aria-label="$t('client.goalRemove')"
          @click="removeGoal(row.key)"
        >
          <Trash2 :size="15" />
        </button>
      </div>
      <button
        v-if="goalRows.length < MAX_GOALS"
        type="button"
        class="secondary goal-add"
        data-test="goal-add"
        @click="addGoal"
      >
        <Plus :size="15" />
        {{ $t('client.goalAdd') }}
      </button>
      <span v-if="weeklyPreview" class="preview-sub" data-test="goal-weekly-preview">
        {{ $t('client.goalWeeklyPreview', { value: weeklyPreview }) }}
      </span>
      <span v-if="!goalsValid" class="goal-error" data-test="goal-error">
        {{ $t('client.goalDuplicate') }}
      </span>
    </div>

    <!-- enables Enter-to-submit; visible actions live in the parent -->
    <button type="submit" class="sr-only" tabindex="-1" aria-hidden="true" />
  </form>
</template>

<style scoped>
.cform {
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
}

/* ---- live preview hero (tinted by the chosen color) ---- */
.preview {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  padding: var(--space-6);
  border: 1px solid color-mix(in srgb, var(--c) 32%, var(--border));
  border-radius: var(--radius);
  background: linear-gradient(
    135deg,
    color-mix(in srgb, var(--c) 20%, var(--surface)),
    color-mix(in srgb, var(--c) 7%, var(--surface))
  );
  transition:
    background 0.25s ease,
    border-color 0.25s ease;
}
.preview-dot {
  width: 56px;
  height: 56px;
  flex: 0 0 auto;
  border-radius: 50%;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  font-size: 28px;
  line-height: 1;
  color: #fff;
  box-shadow: 0 6px 18px color-mix(in srgb, var(--c) 40%, transparent);
  transition:
    background 0.25s ease,
    box-shadow 0.25s ease;
}
.preview-text {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}
.preview-name {
  font-size: 1.4rem;
  font-weight: 700;
  letter-spacing: -0.01em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.preview-name.empty {
  color: var(--text-muted);
  font-weight: 500;
}
.preview-sub {
  font-size: 0.82rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: color-mix(in srgb, var(--c) 65%, var(--text));
}

/* ---- fields ---- */
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.lbl {
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
}
.field input {
  width: 100%;
}
.name-row {
  display: flex;
  gap: var(--space-2);
}
.name-row .icon-input {
  width: 3.25rem;
  flex: 0 0 auto;
  text-align: center;
  font-size: 1.15rem;
}
.name-row input:not(.icon-input) {
  flex: 1 1 auto;
  min-width: 0;
}
.emoji-btn {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 2.5rem;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text-muted);
  cursor: pointer;
}
.emoji-btn:hover {
  color: var(--text);
  background: var(--surface-hover);
}
.two {
  display: flex;
  gap: var(--space-4);
}
.grow {
  flex: 1 1 auto;
}
.cur {
  width: 6rem;
}
.swatches {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}
.swatch-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  padding: 0;
  border-radius: 50%;
  border: 2px solid transparent;
  cursor: pointer;
  color: #fff;
  box-shadow: 0 0 0 1px var(--border);
  transition:
    transform 0.14s cubic-bezier(0.34, 1.56, 0.64, 1),
    box-shadow 0.14s ease;
}
.swatch-btn:hover {
  transform: scale(1.14);
}
.swatch-btn:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--text) 55%, transparent);
}
.swatch-btn.sel {
  transform: scale(1.14);
  box-shadow:
    0 0 0 2px var(--surface),
    0 0 0 4px var(--text);
}
.swatch-check {
  filter: drop-shadow(0 1px 1px rgba(0, 0, 0, 0.35));
}
@media (prefers-reduced-motion: reduce) {
  .swatch-btn,
  .preview,
  .preview-dot {
    transition: none;
  }
  .swatch-btn:hover {
    transform: none;
  }
}
.goal-row {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.goal-row input[type='text'] {
  flex: 1 1 auto;
  min-width: 0;
}
.goal-row input[type='number'] {
  flex: 0 0 5.5rem;
}
.goal-unit {
  font-size: 0.8rem;
  color: var(--text-muted);
  white-space: nowrap;
}
.goal-remove {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  padding: 0;
}
.goal-add {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-2);
  font-size: 0.85rem;
}
.goal-error {
  font-size: 0.8rem;
  color: var(--danger);
}
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  border: 0;
}
</style>
