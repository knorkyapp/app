<script setup lang="ts">
import type { InvoiceProvider, ProviderId } from '@/integrations/invoicing/types'

// Which tool the draft goes to, said before the send. When more than one can
// take this invoice (a token here, a customer there) the user says which;
// with one, a line names it. `selected` is the one the send would use now.
defineProps<{
  providers: InvoiceProvider[]
  selected: InvoiceProvider
  disabled?: boolean
}>()
const chosen = defineModel<ProviderId | null>({ required: true })
</script>

<template>
  <fieldset v-if="providers.length > 1" class="choice" :disabled="disabled">
    <legend class="lbl">{{ $t('invoice.sendTo') }}</legend>
    <label v-for="p in providers" :key="p.id" class="option">
      <input
        type="radio"
        name="invoice-provider"
        :value="p.id"
        :checked="p.id === selected.id"
        :data-test="`invoice-provider-${p.id}`"
        @change="chosen = p.id"
      />
      {{ p.name }}
    </label>
  </fieldset>
  <p v-else class="via" data-test="invoice-via">
    {{ $t('invoice.via', { provider: selected.name }) }}
  </p>
</template>

<style scoped>
.via {
  margin: 0;
  font-size: 0.85rem;
  color: var(--text-muted);
}
.choice {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  margin: 0;
  padding: 0;
  border: none;
}
.lbl {
  width: 100%;
  padding: 0;
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
}
.option {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}
</style>
