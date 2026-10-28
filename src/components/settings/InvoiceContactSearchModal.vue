<script setup lang="ts">
import { ref } from 'vue'
import { ChevronRight, Search, X } from '@lucide/vue'
import { InvoiceApiError } from '@/integrations/invoicing/types'
import type { ContactMatch, InvoiceProvider } from '@/integrations/invoicing/types'

// The search is explicit rather than debounced-as-you-type: Lexware allows two
// requests a second across the whole key, and a keystroke-per-request search
// would spend that budget on a field nobody is waiting on.
const props = defineProps<{ provider: InvoiceProvider }>()
const emit = defineEmits<{ pick: [ContactMatch]; close: [] }>()

const MIN_TERM_LENGTH = 3

const ERROR_KEYS: Record<string, string> = {
  notConfigured: 'invoice.errors.notConfigured',
  unauthorized: 'invoice.errors.unauthorized',
  rateLimited: 'invoice.errors.rateLimited',
  server: 'invoice.errors.server',
  network: 'invoice.errors.network',
}

const term = ref('')
const results = ref<ContactMatch[]>([])
const searched = ref(false)
const busy = ref(false)
const tooShort = ref(false)
const errorKey = ref<string | null>(null)

const vFocus = { mounted: (el: HTMLInputElement) => el.focus() }

async function run() {
  const trimmed = term.value.trim()
  tooShort.value = trimmed.length < MIN_TERM_LENGTH
  if (tooShort.value) return

  busy.value = true
  errorKey.value = null
  try {
    results.value = await props.provider.searchContacts(trimmed)
    searched.value = true
  } catch (err) {
    results.value = []
    searched.value = false
    errorKey.value =
      err instanceof InvoiceApiError
        ? (ERROR_KEYS[err.kind] ?? 'invoice.errors.unknown')
        : 'invoice.errors.unknown'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div
    class="overlay"
    :data-test="`${provider.id}-search-overlay`"
    @click.self="emit('close')"
    @keyup.escape="emit('close')"
  >
    <div
      class="dialog card stack"
      role="dialog"
      aria-modal="true"
      :data-test="`${provider.id}-search-modal`"
    >
      <header class="head">
        <h2>{{ $t('invoice.contactConnectTitle', { provider: provider.name }) }}</h2>
        <button
          type="button"
          class="icon"
          :data-test="`${provider.id}-search-close`"
          :title="$t('common.close')"
          :aria-label="$t('common.close')"
          @click="emit('close')"
        >
          <X :size="16" />
        </button>
      </header>

      <div class="search">
        <!-- `keydown` with `prevent`, not `keyup`: this dialog is rendered
             inside the client form, whose sr-only submit button turns a bare
             Enter into implicit form submission — saving the client and
             leaving the page mid-search. Enter here means "search". -->
        <input
          v-model="term"
          v-focus
          type="search"
          autocomplete="off"
          :data-test="`${provider.id}-search`"
          :placeholder="$t('invoice.contactSearchPlaceholder')"
          :aria-label="$t('invoice.contactSearchPlaceholder')"
          @keydown.enter.prevent="run"
        />
        <button type="button" :data-test="`${provider.id}-search-go`" :disabled="busy" @click="run">
          <Search :size="14" />
          {{ $t('invoice.contactSearch') }}
        </button>
      </div>

      <p v-if="tooShort" class="muted msg" :data-test="`${provider.id}-too-short`">
        {{ $t('invoice.contactTooShort') }}
      </p>
      <p v-else-if="errorKey" class="error msg" :data-test="`${provider.id}-error`">
        {{ $t(errorKey, { provider: provider.name }) }}
      </p>
      <p
        v-else-if="searched && results.length === 0"
        class="muted msg"
        :data-test="`${provider.id}-empty`"
      >
        {{ $t('invoice.contactNoResults') }}
      </p>
      <p v-else-if="results.length" class="muted msg" :data-test="`${provider.id}-pick-hint`">
        {{ $t('invoice.contactPickHint') }}
      </p>

      <ul v-if="results.length" class="options">
        <li v-for="contact in results" :key="contact.id">
          <button
            type="button"
            class="option"
            :data-test="`${provider.id}-result`"
            @click="emit('pick', contact)"
          >
            <span class="text">
              <span class="name">{{ contact.label }}</span>
              <span v-if="contact.customerNumber" class="muted number">
                {{ $t('invoice.contactNumber', { number: contact.customerNumber }) }}
              </span>
            </span>
            <ChevronRight :size="16" class="go" />
          </button>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(20, 28, 44, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 50;
}
.dialog {
  width: calc(100% - var(--space-8));
  max-width: 460px;
  /* the list scrolls inside; the dialog itself never outgrows the window */
  max-height: min(70vh, 560px);
}
.head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}
.head h2 {
  flex: 1 1 auto;
  margin: 0;
  font-size: 1rem;
}
.icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-muted);
}
.icon:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.search {
  display: flex;
  gap: var(--space-2);
}
.search input {
  flex: 1;
  min-width: 0;
}
.search button {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
}
.msg {
  margin: 0;
  font-size: 0.85rem;
}
.options {
  flex: 1 1 auto;
  min-height: 0;
  list-style: none;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--bg);
}
.options li + li {
  border-top: 1px solid var(--border);
}
/* Full-width rows that shed the global button styling. The colour matters
   most: left to the global white-on-primary text, the name disappeared and
   only the grey number showed. */
.option {
  width: 100%;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  font-weight: 400;
  text-align: left;
}
.option:hover,
.option:focus-visible {
  filter: none;
  background: var(--surface-hover);
}
.text {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.name {
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.number {
  font-size: 0.8rem;
}
.go {
  flex: none;
  color: var(--text-muted);
}
.error {
  color: var(--danger);
}
</style>
