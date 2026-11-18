<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Smile, Plus, Trash2 } from '@lucide/vue'
import type { Client, NewClientGoal, TaxType } from '@/domain/types'
import { isWindowsDesktop } from '@/utils/desktopPlatform'
import { MAX_GOALS, useClientGoalRows } from '@/composables/useClientGoalRows'
import IdentityPreview from '@/components/IdentityPreview.vue'
import ColorSwatches from '@/components/ColorSwatches.vue'
import { DEFAULT_COLOR } from '@/config/colors'
import ClientInvoicingFields from '@/components/ClientInvoicingFields.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

export interface ClientFormPayload {
  name: string
  color: string
  icon: string
  hourlyRateCents: number | null
  currency: string
  goals: NewClientGoal[]
  lexwareContactId: string | null
  sevdeskContactId: string | null
  easybillCustomerId: string | null
  taxType: TaxType
  taxRatePercentage: number
}

const props = defineProps<{ initial?: Client | null }>()
const emit = defineEmits<{
  submit: [ClientFormPayload]
  cancel: []
  'can-save': [boolean]
  /** Any unsaved change, even one that cannot be saved yet. */
  dirty: [boolean]
}>()

const name = ref(props.initial?.name ?? '')
const icon = ref(props.initial?.icon ?? '')
const color = ref(props.initial?.color ?? DEFAULT_COLOR)
const rate = ref<number | null>(
  props.initial?.hourlyRateCents != null ? props.initial.hourlyRateCents / 100 : null,
)
const currency = ref(props.initial?.currency ?? 'EUR')
const lexwareContactId = ref<string | null>(props.initial?.lexwareContactId ?? null)
const sevdeskContactId = ref<string | null>(props.initial?.sevdeskContactId ?? null)
const easybillCustomerId = ref<string | null>(props.initial?.easybillCustomerId ?? null)
const taxType = ref<TaxType>(props.initial?.taxType ?? 'net')
const DEFAULT_TAX_RATE = 19
// `v-model.number` hands back '' for a cleared or non-numeric field, so the
// bound value is not always a number however this is typed.
const taxRatePercentage = ref<number | string>(props.initial?.taxRatePercentage ?? DEFAULT_TAX_RATE)

const vFocus = { mounted: (el: HTMLInputElement) => el.focus() }
const emojiPanel = isWindowsDesktop()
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

const { goalRows, addGoal, removeGoal, normGoals, goalsValid, weeklyPreview } = useClientGoalRows(
  computed(() => props.initial?.goals),
)

/** What the form would save, in one shape for both the form and a stored client. */
function values(v: {
  name: string
  color: string
  icon: string
  hourlyRateCents: number | null
  currency: string
  lexwareContactId: string | null
  sevdeskContactId: string | null
  easybillCustomerId: string | null
  taxType: TaxType
  taxRatePercentage: number
  goals: { label: string; minutes: number }[]
}): string {
  // the goal id is deliberately left out: it answers "has the user changed
  // anything?", and carrying an unchanged goal's id back is not a change
  return JSON.stringify([
    v.name,
    v.color,
    v.icon,
    v.hourlyRateCents,
    v.currency,
    v.lexwareContactId,
    v.sevdeskContactId,
    v.easybillCustomerId,
    v.taxType,
    v.taxRatePercentage,
    v.goals.map(({ label, minutes }) => ({ label, minutes })),
  ])
}

/** An untouched form: the saved client, or a new form's defaults. */
const startValues = computed(() => {
  const init = props.initial
  return values({
    name: init?.name ?? '',
    color: init?.color ?? DEFAULT_COLOR,
    icon: init?.icon ?? '',
    hourlyRateCents: init?.hourlyRateCents ?? null,
    currency: init?.currency ?? 'EUR',
    lexwareContactId: init?.lexwareContactId ?? null,
    sevdeskContactId: init?.sevdeskContactId ?? null,
    easybillCustomerId: init?.easybillCustomerId ?? null,
    taxType: init?.taxType ?? 'net',
    taxRatePercentage: init?.taxRatePercentage ?? DEFAULT_TAX_RATE,
    goals: init?.goals ?? [],
  })
})

/** Anything changed since the form opened or was last saved, valid or not. */
const dirty = computed(
  () =>
    values({
      name: trimmedName.value,
      color: color.value,
      icon: normIcon.value,
      hourlyRateCents: normCents.value,
      currency: normCurrency.value,
      lexwareContactId: lexwareContactId.value,
      sevdeskContactId: sevdeskContactId.value,
      easybillCustomerId: easybillCustomerId.value,
      taxType: taxType.value,
      taxRatePercentage: normTaxRate.value,
      goals: normGoals.value,
    }) !== startValues.value,
)

// Enable saving only when there's something worth saving: a name is required,
// and for an existing client at least one field must differ from the saved value.
const canSave = computed(() => {
  if (trimmedName.value === '') return false
  if (!goalsValid.value) return false
  return !props.initial || dirty.value // create: a name is enough
})
watch(canSave, (v) => emit('can-save', v), { immediate: true })
watch(dirty, (v) => emit('dirty', v), { immediate: true })

async function openEmojiPicker() {
  iconInput.value?.focus()
  if (!emojiPanel) return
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
    sevdeskContactId: sevdeskContactId.value,
    easybillCustomerId: easybillCustomerId.value,
    taxType: taxType.value,
    taxRatePercentage: normTaxRate.value,
  })
}

defineExpose({ submit })
</script>

<template>
  <form class="cform" @submit.prevent="submit">
    <IdentityPreview
      :name="name"
      :icon="icon"
      :color="color"
      :rate="ratePreview"
      :placeholder="$t('client.namePlaceholder')"
    />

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
        <BaseButton
          v-if="emojiPanel"
          variant="plain"
          class="emoji-btn"
          data-test="emoji-pick"
          :title="$t('client.iconHint')"
          @click="openEmojiPicker"
        >
          <Smile :size="18" />
        </BaseButton>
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
      <ColorSwatches v-model="color" />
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

    <ClientInvoicingFields
      v-model:tax-type="taxType"
      v-model:tax-rate-percentage="taxRatePercentage"
      v-model:lexware-contact-id="lexwareContactId"
      v-model:sevdesk-contact-id="sevdeskContactId"
      v-model:easybill-customer-id="easybillCustomerId"
    />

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
        <BaseButton
          variant="plain"
          class="quiet goal-remove"
          data-test="goal-remove"
          :title="$t('client.goalRemove')"
          :aria-label="$t('client.goalRemove')"
          @click="removeGoal(row.key)"
        >
          <Trash2 :size="15" />
        </BaseButton>
      </div>
      <BaseButton
        v-if="goalRows.length < MAX_GOALS"
        class="goal-add"
        data-test="goal-add"
        @click="addGoal"
      >
        <Plus :size="15" />
        {{ $t('client.goalAdd') }}
      </BaseButton>
      <span v-if="weeklyPreview" class="preview-sub" data-test="goal-weekly-preview">
        {{ $t('client.goalWeeklyPreview', { value: weeklyPreview }) }}
      </span>
      <span v-if="!goalsValid" class="goal-error" data-test="goal-error">
        {{ $t('client.goalDuplicate') }}
      </span>
    </div>

    <!-- enables Enter-to-submit; visible actions live in the parent -->
    <BaseButton variant="plain" type="submit" class="sr-only" tabindex="-1" aria-hidden="true" />
  </form>
</template>

<style scoped>
.cform {
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
}

/* the goals' weekly summary */
.preview-sub {
  font-size: 0.82rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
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
