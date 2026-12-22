<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { isTauri } from '@/storage'
import { useClientsStore } from '@/stores/clients'
import { rangeOfMonth, useDashboardStats } from '@/composables/useDashboardStats'
import { clientScope } from '@/utils/reportScope'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import { useFormat } from '@/composables/useFormat'
import InvoiceExport from '@/components/report/InvoiceExport.vue'

// Creating a client's invoice for one month, as a page of its own: the month
// report links here from each client's card. The report is built here again,
// from the same stores and the same rule, so it bills what the report showed.
const route = useRoute('/invoice/[client]/[month]')
const router = useRouter()
const { t } = useI18n()
const clients = useClientsStore()
const fmt = useFormat()

const clientId = computed(() => String(route.params.client))
const monthKey = computed(() => String(route.params.month)) // "YYYY-MM"
const monthLabel = computed(() => fmt.month(monthKey.value))

const { monthReport, reload } = useDashboardStats(
  () => clientScope(clientId.value),
  () => rangeOfMonth(monthKey.value),
)
const client = computed(() => clients.lookup.get(clientId.value) ?? null)
const report = computed(
  () => monthReport(monthKey.value).find((r) => r.clientId === clientId.value) ?? null,
)

// gate the not-found notice on a finished load, so a reload of this URL does
// not flash it before the stores are filled
const loaded = ref(false)
onMounted(async () => {
  await reload()
  loaded.value = true
})

// Desktop only: the Lexware API key lives in the OS credential store, which the
// browser build has no access to.
const canInvoice = isTauri()

const reportPath = computed(
  () => `/reports/${monthKey.value}?client=${encodeURIComponent(clientId.value)}`,
)

/** Back to where the user came from; to the month's report on a direct visit. */
function leave() {
  if (router.options.history.state.back) router.back()
  else void router.replace(reportPath.value)
}

const crumbs = computed(() => [
  { label: t('nav.clients'), to: '/clients', inTitleBar: true },
  { label: client.value?.name ?? '…', to: '/', inTitleBar: true },
  { label: monthLabel.value, to: reportPath.value },
  { label: t('invoice.exportTitle') },
])
useBreadcrumbs(crumbs)
</script>

<template>
  <section class="page stack" data-test="invoice-page">
    <header class="inv-head">
      <h1>{{ $t('invoice.exportTitle') }}</h1>
      <span class="muted">{{ client?.name ?? '…' }} · {{ monthLabel }}</span>
    </header>

    <p v-if="!canInvoice" class="card muted" data-test="invoice-desktop-only">
      {{ $t('invoice.desktopOnly') }}
    </p>
    <div v-else-if="report && client" class="card">
      <InvoiceExport :report="report" :client="client" :month-key="monthKey" @close="leave" />
    </div>
    <p v-else-if="loaded" class="card muted" data-test="invoice-nothing">
      {{ $t('invoice.nothingToInvoice') }}
    </p>
  </section>
</template>

<style scoped>
.inv-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
}
.inv-head h1 {
  margin: 0;
}
.card {
  max-width: 760px;
}
</style>
