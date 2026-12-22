<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { FileSpreadsheet, Printer } from '@lucide/vue'
import { useClientsStore } from '@/stores/clients'
import { useSettingsStore } from '@/stores/settings'
import { rangeOfMonth, useDashboardStats } from '@/composables/useDashboardStats'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import { useFormat } from '@/composables/useFormat'
import { clientScope } from '@/utils/reportScope'
import { sheetRows, type SheetRow } from '@/utils/timesheet'
import { timesheetXlsx } from '@/utils/timesheetXlsx'
import { saveBinaryFile } from '@/utils/saveBinaryFile'
import { announce } from '@/a11y/announcer'
import { createLogger } from '@/utils/log'
import TimesheetPaper from '@/components/report/TimesheetPaper.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// One client's month as a timesheet (Stundenzettel): one row per day, to print
// or save as a PDF from the print window, or to save as an Excel file. Free,
// on the desktop and on the web. The month report links here from each card.
const route = useRoute('/timesheet/[client]/[month]')
const { t } = useI18n()
const clients = useClientsStore()
const settings = useSettingsStore()
const fmt = useFormat()
const log = createLogger('timesheet')

const clientId = computed(() => String(route.params.client))
const monthKey = computed(() => String(route.params.month)) // "YYYY-MM"
const monthLabel = computed(() => fmt.month(monthKey.value))
const client = computed(() => clients.lookup.get(clientId.value) ?? null)

const { timesheet, reload } = useDashboardStats(
  () => clientScope(clientId.value),
  () => rangeOfMonth(monthKey.value),
)
const validMonth = computed(() => /^\d{4}-(0[1-9]|1[0-2])$/.test(monthKey.value))
const rows = computed<SheetRow[]>(() =>
  validMonth.value ? sheetRows(timesheet(monthKey.value, clientId.value)) : [],
)
const hasTime = computed(() => rows.value.some((row) => row.workedMin > 0))
const title = computed(() => t('timesheet.title', { month: monthLabel.value }))

const loaded = ref(false)
onMounted(async () => {
  await reload()
  loaded.value = true
})

const reportPath = computed(
  () => `/reports/${monthKey.value}?client=${encodeURIComponent(clientId.value)}`,
)
const crumbs = computed(() => [
  { label: t('nav.clients'), to: '/clients', inTitleBar: true },
  { label: client.value?.name ?? '…', to: '/', inTitleBar: true },
  { label: monthLabel.value, to: reportPath.value },
  { label: t('timesheet.pageTitle') },
])
useBreadcrumbs(crumbs)

function print() {
  window.print()
}

const dayFormat = computed(
  () =>
    new Intl.DateTimeFormat(settings.locale, {
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
    }),
)
const saveState = ref<'idle' | 'saved' | 'failed'>('idle')

async function saveExcel() {
  const name = client.value?.name ?? ''
  const bytes = timesheetXlsx(rows.value, {
    title: `${title.value} · ${name}`,
    sheetName: monthLabel.value,
    name: t('timesheet.name'),
    client: t('timesheet.client'),
    clientName: name,
    day: t('timesheet.day'),
    start: t('timesheet.start'),
    end: t('timesheet.end'),
    breakMinutes: t('timesheet.breakMinutes'),
    hours: t('timesheet.hours'),
    tasks: t('timesheet.tasks'),
    total: t('timesheet.total'),
    signature: t('timesheet.signature'),
    signatureClient: t('timesheet.signatureClient'),
    dayLabel: (row) => dayFormat.value.format(new Date(`${row.date}T12:00:00`)),
  })
  const file = `${t('timesheet.pageTitle')} ${name} ${monthKey.value}`
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .trim()
  try {
    const saved = await saveBinaryFile(bytes, `${file}.xlsx`, {
      name: t('timesheet.excelFilter'),
      extension: 'xlsx',
      mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    if (!saved) return
    saveState.value = 'saved'
    announce(t('timesheet.saved'))
  } catch (error) {
    log.error('saving the timesheet failed', error)
    saveState.value = 'failed'
  }
}
</script>

<template>
  <section class="page stack" data-test="timesheet-page">
    <header class="ts-head">
      <div class="ts-title">
        <h1>{{ $t('timesheet.pageTitle') }}</h1>
        <span class="muted">{{ client?.name ?? '…' }} · {{ monthLabel }}</span>
      </div>
      <div v-if="client && validMonth" class="ts-actions">
        <BaseButton variant="primary" class="ts-btn" data-test="timesheet-print" @click="print">
          <Printer :size="15" />
          {{ $t('timesheet.print') }}
        </BaseButton>
        <BaseButton
          variant="secondary"
          class="ts-btn"
          data-test="timesheet-excel"
          @click="saveExcel"
        >
          <FileSpreadsheet :size="15" />
          {{ $t('timesheet.excel') }}
        </BaseButton>
      </div>
    </header>

    <p v-if="loaded && (!client || !validMonth)" class="card muted" data-test="timesheet-not-found">
      {{ $t('timesheet.notFound') }}
      <RouterLink :to="reportPath">{{ $t('timesheet.back') }}</RouterLink>
    </p>
    <template v-else-if="client">
      <p class="muted intro">{{ $t('timesheet.intro') }}</p>
      <p v-if="saveState === 'failed'" class="problem" role="alert">
        {{ $t('timesheet.saveFailed') }}
      </p>
      <p v-else-if="saveState === 'saved'" class="muted" role="status">
        {{ $t('timesheet.saved') }}
      </p>
      <p v-if="loaded && !hasTime" class="card muted" data-test="timesheet-empty">
        {{ $t('timesheet.empty') }}
      </p>
      <div class="paper-wrap">
        <TimesheetPaper :title="title" :client-name="client.name" :rows="rows" />
      </div>
      <!-- the printed copy sits straight under body, so nothing else takes up the page -->
      <Teleport to="body">
        <div class="timesheet-print" aria-hidden="true">
          <TimesheetPaper :title="title" :client-name="client.name" :rows="rows" />
        </div>
      </Teleport>
    </template>
  </section>
</template>

<style scoped>
.ts-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: var(--space-3);
}
.ts-title {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-3);
  min-width: 0;
}
.ts-title h1 {
  margin: 0;
}
.ts-actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
.ts-btn {
  gap: var(--space-2);
}
.intro {
  max-width: 70ch;
  margin: 0;
}
.problem {
  margin: 0;
  color: var(--danger);
}
/* the sheet keeps its width; a narrow window scrolls it sideways */
.paper-wrap {
  overflow-x: auto;
  max-width: 860px;
}
.paper-wrap > :deep(.timesheet) {
  min-width: 560px;
}
@media (max-width: 640px) {
  .ts-btn {
    min-height: 44px;
  }
}
</style>

<style>
.timesheet-print {
  display: none;
}
/* Printing prints the sheet alone, on one A4 page. */
@media print {
  @page {
    size: A4 portrait;
    margin: 12mm;
  }
  /* only while this page is open: its print copy is then a child of body */
  html:has(body > .timesheet-print),
  body:has(> .timesheet-print) {
    background: #fff !important;
  }
  body:has(> .timesheet-print) > :not(.timesheet-print) {
    display: none !important;
  }
  .timesheet-print {
    display: block;
  }
}
</style>
