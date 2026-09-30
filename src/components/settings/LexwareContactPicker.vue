<script setup lang="ts">
import { ref } from 'vue'
import { Search, X } from '@lucide/vue'
import { searchContacts } from '@/integrations/lexware/contacts'
import { LexwareApiError } from '@/integrations/lexware/types'
import type { LexwareContact } from '@/integrations/lexware/types'

// The search is explicit rather than debounced-as-you-type: Lexware allows two
// requests a second across the whole key, and a keystroke-per-request search
// would spend that budget on a field nobody is waiting on.
const props = defineProps<{
  modelValue: string | null
  /** The linked contact's name, when the parent already knows it. */
  linkedLabel?: string | null
}>()

const emit = defineEmits<{
  'update:modelValue': [string | null]
  /** The picked contact's label, so the parent can show it without a re-fetch. */
  picked: [string]
}>()

const MIN_TERM_LENGTH = 3

const term = ref('')
const results = ref<LexwareContact[]>([])
const searched = ref(false)
const busy = ref(false)
const tooShort = ref(false)
const errorKey = ref<string | null>(null)

const ERROR_KEYS: Record<string, string> = {
  notConfigured: 'invoice.errors.notConfigured',
  unauthorized: 'invoice.errors.unauthorized',
  rateLimited: 'invoice.errors.rateLimited',
  server: 'invoice.errors.server',
  network: 'invoice.errors.network',
}

async function run() {
  const trimmed = term.value.trim()
  tooShort.value = trimmed.length < MIN_TERM_LENGTH
  if (tooShort.value) return

  busy.value = true
  errorKey.value = null
  try {
    results.value = await searchContacts(trimmed)
    searched.value = true
  } catch (err) {
    results.value = []
    searched.value = false
    errorKey.value =
      err instanceof LexwareApiError
        ? (ERROR_KEYS[err.kind] ?? 'invoice.errors.unknown')
        : 'invoice.errors.unknown'
  } finally {
    busy.value = false
  }
}

function pick(contact: LexwareContact) {
  emit('update:modelValue', contact.id)
  emit('picked', contact.label)
  results.value = []
  searched.value = false
  term.value = ''
}

function clear() {
  emit('update:modelValue', null)
}
</script>

<template>
  <div class="picker stack">
    <p v-if="props.modelValue" class="linked" data-test="lexware-linked">
      <span class="label">{{ props.linkedLabel || props.modelValue }}</span>
      <button type="button" class="clear" data-test="lexware-clear" @click="clear">
        <X :size="14" />
        {{ $t('common.delete') }}
      </button>
    </p>
    <p v-else class="muted small" data-test="lexware-unlinked">
      {{ $t('invoice.contactUnlinked') }}
    </p>

    <div class="search">
      <!-- `keydown` with `prevent`, not `keyup`: this field lives inside the
           client form, whose sr-only submit button turns a bare Enter into
           implicit form submission — saving the client and leaving the page
           mid-search. Enter here means "search", and nothing else. -->
      <input
        v-model="term"
        type="search"
        data-test="lexware-search"
        :placeholder="$t('invoice.contactSearchPlaceholder')"
        @keydown.enter.prevent="run"
      />
      <button type="button" data-test="lexware-search-go" :disabled="busy" @click="run">
        <Search :size="14" />
        {{ $t('invoice.contactSearch') }}
      </button>
    </div>

    <p v-if="tooShort" class="muted small" data-test="lexware-too-short">
      {{ $t('invoice.contactTooShort') }}
    </p>
    <p v-else-if="errorKey" class="error small" data-test="lexware-error">{{ $t(errorKey) }}</p>
    <p v-else-if="searched && results.length === 0" class="muted small" data-test="lexware-empty">
      {{ $t('invoice.contactNoResults') }}
    </p>

    <ul v-if="results.length" class="results">
      <li v-for="contact in results" :key="contact.id">
        <button type="button" class="result" data-test="lexware-result" @click="pick(contact)">
          <span class="name">{{ contact.label }}</span>
          <span v-if="contact.customerNumber" class="muted small">{{
            contact.customerNumber
          }}</span>
        </button>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.search {
  display: flex;
  gap: var(--space-2);
}
.search input {
  flex: 1;
  min-width: 0;
}
.search button,
.clear {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-4);
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  font: inherit;
  font-size: 0.85rem;
  cursor: pointer;
}
.linked {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
  margin: 0;
}
.results {
  list-style: none;
  margin: 0;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  max-height: 220px;
  overflow-y: auto;
}
.result {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-3);
  width: 100%;
  padding: var(--space-2) var(--space-3);
  background: none;
  border: none;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.result:hover {
  background: var(--surface-hover);
}
.error {
  color: var(--danger, #d23b3b);
}
</style>
