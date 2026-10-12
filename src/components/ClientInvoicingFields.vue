<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { TAX_TYPES, type TaxType } from '@/domain/types'
import { fetchTaxRequirement } from '@/integrations/lexware/profile'
import LexwareContactPicker from '@/components/settings/LexwareContactPicker.vue'

// How a client is invoiced: tax type, VAT rate and the Lexware customer.
const taxType = defineModel<TaxType>('taxType', { required: true })
// `v-model.number` hands back '' for a cleared or non-numeric field.
const taxRatePercentage = defineModel<number | string>('taxRatePercentage', { required: true })
const lexwareContactId = defineModel<string | null>('lexwareContactId', { required: true })

const { t } = useI18n()

// Only known after a pick; on load the picker just says a customer is linked.
const contactLabel = ref<string | null>(null)
/** Says what picking the customer changed about the tax type, and why. */
const taxNote = ref<string | null>(null)

/**
 * Connecting a Lexware customer sets the tax type the Lexware account asks
 * for: a small business can only send VAT-free invoices, and anyone else's
 * account names its own pricing. Only on a pick — opening the form changes
 * nothing — and only when Lexware answers: otherwise the choice stays.
 */
async function onPicked(label: string) {
  contactLabel.value = label
  taxNote.value = null
  const requirement = await fetchTaxRequirement()
  if (!requirement || requirement.taxType === taxType.value) return
  taxType.value = requirement.taxType
  taxNote.value =
    requirement.reason === 'smallBusiness'
      ? t('invoice.taxFromLexware.smallBusiness')
      : t('invoice.taxFromLexware.account', {
          type: t(`invoice.taxTypes.${requirement.taxType}`),
        })
}
</script>

<template>
  <div class="two">
    <label class="field grow">
      <span class="lbl">{{ $t('invoice.taxType') }}</span>
      <select v-model="taxType" data-test="client-tax-type" @change="taxNote = null">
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
  <p v-if="taxNote" class="note" data-test="client-tax-note">{{ taxNote }}</p>

  <div class="field">
    <span class="lbl">{{ $t('invoice.lexwareContact') }}</span>
    <LexwareContactPicker
      v-model="lexwareContactId"
      :linked-label="contactLabel"
      @picked="onPicked"
    />
  </div>
</template>

<style scoped>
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
.field input,
.field select {
  width: 100%;
  min-width: 0;
}
.two {
  display: flex;
  gap: var(--space-4);
}
.grow {
  flex: 1 1 auto;
  min-width: 0;
}
/* never shrinks: on a phone the tax-type select took the row and squeezed the
   rate to a sliver too narrow for "19" */
.cur {
  flex: 0 0 6rem;
}
.note {
  margin: calc(-1 * var(--space-4)) 0 0;
  font-size: 0.8rem;
  color: var(--text-muted);
}
</style>
