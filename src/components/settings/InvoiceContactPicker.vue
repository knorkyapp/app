<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Link2, Unlink } from '@lucide/vue'
import type { ContactMatch, InvoiceProvider } from '@/integrations/invoicing/types'
import ConfirmDialog from '@/components/ConfirmDialog.vue'
import InvoiceContactSearchModal from './InvoiceContactSearchModal.vue'

// A linked client offers no search: there is nothing to look for until the
// link is undone, and a live search box next to a linked customer read as if
// the link were still open to change.
const props = defineProps<{
  modelValue: string | null
  /** The tool the contact lives in. */
  provider: InvoiceProvider
  /** The linked contact's name, when the parent already knows it. */
  linkedLabel?: string | null
}>()

const emit = defineEmits<{
  'update:modelValue': [string | null]
  /** The picked contact's label, so the parent can show it without a re-fetch. */
  picked: [string]
}>()

const { t } = useI18n()

const searching = ref(false)
const confirmingDisconnect = ref(false)

// The name is only known after a pick in this form; the stored link is just
// the tool's internal id, which means nothing to the user, so it is never shown.
const name = computed(() => props.linkedLabel || null)
const disconnectMessage = computed(() =>
  name.value
    ? t('invoice.contactDisconnectMessage', { name: name.value, provider: props.provider.name })
    : t('invoice.contactDisconnectMessageUnnamed', { provider: props.provider.name }),
)

function pick(contact: ContactMatch) {
  searching.value = false
  emit('update:modelValue', contact.id)
  emit('picked', contact.label)
}

function disconnect() {
  confirmingDisconnect.value = false
  emit('update:modelValue', null)
}
</script>

<template>
  <div class="picker">
    <template v-if="props.modelValue">
      <span class="label" :data-test="`${provider.id}-linked`">{{
        name ?? $t('invoice.contactLinked', { provider: provider.name })
      }}</span>
      <button
        type="button"
        class="secondary action"
        :data-test="`${provider.id}-clear`"
        @click="confirmingDisconnect = true"
      >
        <Unlink :size="14" />
        {{ $t('invoice.contactDisconnect') }}
      </button>
    </template>
    <template v-else>
      <span class="muted label" :data-test="`${provider.id}-unlinked`">
        {{ $t('invoice.contactUnlinked', { provider: provider.name }) }}
      </span>
      <button
        type="button"
        class="secondary action"
        :data-test="`${provider.id}-connect`"
        @click="searching = true"
      >
        <Link2 :size="14" />
        {{ $t('invoice.contactConnect') }}
      </button>
    </template>

    <InvoiceContactSearchModal
      v-if="searching"
      :provider="provider"
      @pick="pick"
      @close="searching = false"
    />

    <ConfirmDialog
      v-if="confirmingDisconnect"
      :title="t('invoice.contactDisconnectTitle', { provider: provider.name })"
      :message="disconnectMessage"
      :confirm-label="t('invoice.contactDisconnect')"
      @confirm="disconnect"
      @cancel="confirmingDisconnect = false"
    />
  </div>
</template>

<style scoped>
.picker {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}
.label {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.action {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  font-size: 0.85rem;
}
</style>
