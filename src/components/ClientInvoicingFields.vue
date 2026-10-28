<script setup lang="ts">
import { computed, onMounted, ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { TAX_TYPES, type TaxType } from '@/domain/types'
import { getSecret } from '@/integrations/secrets'
import { offeredProviders } from '@/integrations/invoicing/registry'
import type { ContactField, InvoiceProvider, ProviderId } from '@/integrations/invoicing/types'
import InvoiceContactPicker from '@/components/settings/InvoiceContactPicker.vue'

// How a client is invoiced: tax type, VAT rate and its customer in each
// invoicing tool.
const taxType = defineModel<TaxType>('taxType', { required: true })
// `v-model.number` hands back '' for a cleared or non-numeric field.
const taxRatePercentage = defineModel<number | string>('taxRatePercentage', { required: true })
const lexwareContactId = defineModel<string | null>('lexwareContactId', { required: true })
const sevdeskContactId = defineModel<string | null>('sevdeskContactId', { default: null })
const easybillCustomerId = defineModel<string | null>('easybillCustomerId', { default: null })
const contacts: Record<ContactField, Ref<string | null>> = {
  lexwareContactId,
  sevdeskContactId,
  easybillCustomerId,
}

const { t } = useI18n()

/** The tools with a token on this computer. */
const stored = ref(new Set<ProviderId>())
onMounted(async () => {
  // Lexware Office shows whatever its token: with no other tool offered there
  // is nothing to look up, and the form reads no keychain, as it always did.
  const others = offeredProviders().filter((p) => p.id !== 'lexware')
  for (const provider of others) {
    // no store, no token: the tool is simply not offered
    const token = await getSecret(provider.account).catch(() => null)
    if (token) stored.value = new Set([...stored.value, provider.id])
  }
})

/**
 * Lexware Office always, as before there were others; another tool once its
 * token is stored, or while this client is still linked to it, so the link
 * can be undone.
 */
const shown = computed(() =>
  offeredProviders().filter(
    (p) => p.id === 'lexware' || stored.value.has(p.id) || contacts[p.contactField].value,
  ),
)

// Only known after a pick; on load the picker just says a customer is linked.
const contactLabels = ref<Partial<Record<ProviderId, string>>>({})
/** Says what picking the customer changed about the tax type, and why. */
const taxNote = ref<string | null>(null)

/**
 * Connecting a customer in a tool that can tell (Lexware Office) sets the tax
 * type its account asks for: a small business can only send VAT-free
 * invoices, and anyone else's account names its own pricing. Only on a pick —
 * opening the form changes nothing — and only when the tool answers.
 */
async function onPicked(provider: InvoiceProvider, label: string) {
  contactLabels.value = { ...contactLabels.value, [provider.id]: label }
  taxNote.value = null
  const requirement = await provider.taxRequirement?.()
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

  <div v-for="provider in shown" :key="provider.id" class="field">
    <span class="lbl">{{ $t('invoice.contactIn', { provider: provider.name }) }}</span>
    <InvoiceContactPicker
      v-model="contacts[provider.contactField].value"
      :provider="provider"
      :linked-label="contactLabels[provider.id] ?? null"
      @picked="(label: string) => onPicked(provider, label)"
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
