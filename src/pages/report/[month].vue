<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useSettingsStore } from '@/stores/settings'
import { useClientsStore } from '@/stores/clients'
import { useTasksStore } from '@/stores/tasks'
import { useDashboardStats } from '@/composables/useDashboardStats'
import { presetRange, routeQueryFrom } from '@/composables/useReportQuery'
import type { EntryQuery } from '@/domain/types'
import { Copy, Check, SlidersHorizontal } from '@lucide/vue'
import { formatDuration } from '@/utils/duration'
import { useFormat } from '@/composables/useFormat'
import { toCsv } from '@/utils/csv'
import { useCopyFeedback } from '@/composables/useCopyFeedback'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import TaskDrawer from '@/components/TaskDrawer.vue'
import { isTauri } from '@/storage'
import InvoiceExportModal from '@/components/report/InvoiceExportModal.vue'
import MonthReportCard from '@/components/report/MonthReportCard.vue'
import type { ClientReport } from '@/utils/monthReport'

const route = useRoute('/report/[month]')
const router = useRouter()
const { t } = useI18n()
const settings = useSettingsStore()
const clients = useClientsStore()
const tasks = useTasksStore()
const fmt = useFormat()

const monthKey = computed(() => String(route.params.month)) // "YYYY-MM"
const scopeClientId = computed(() => {
  const q = route.query.client
  return typeof q === 'string' && q.length ? q : null
})

const { monthReport } = useDashboardStats(() => scopeClientId.value)
const report = computed(() => monthReport(monthKey.value))

const monthLabel = computed(() => fmt.month(monthKey.value))

// Hand this month off to the flexible report, pre-scoped to the same month and
// client so the numbers match what is on screen. A malformed month param falls
// back to the current month rather than erroring.
function openFlexibleReport() {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey.value)
  const anchor = match ? new Date(Number(match[1]), Number(match[2]) - 1, 1) : new Date()
  const query: EntryQuery = {
    ...presetRange('thisMonth', anchor),
    clientIds: scopeClientId.value ? [scopeClientId.value] : undefined,
  }
  router.push({ path: '/report', query: routeQueryFrom(query, ['client'], 'overview') })
}

// worked-time display format, cycled by clicking the Aufwand column: hm → clock → decimal,
// seeded from the user's chosen duration format
const WORKED_FORMATS = ['hm', 'clock', 'decimal'] as const
const workedFormatIndex = ref(Math.max(0, WORKED_FORMATS.indexOf(settings.durationFormat)))
function cycleWorkedFormat() {
  workedFormatIndex.value = (workedFormatIndex.value + 1) % WORKED_FORMATS.length
}
function formatWorked(ms: number): string {
  return formatDuration(ms, {
    style: WORKED_FORMATS[workedFormatIndex.value],
    locale: fmt.numberLocale.value,
  })
}

// build a Client/Project/Task/Worked CSV of the whole report (current time format)
function reportCsv(): string {
  const rows: string[][] = [
    [
      t('report.client'),
      t('report.project'),
      t('report.issue'),
      t('report.task'),
      t('report.worked'),
    ],
  ]
  for (const c of report.value)
    for (const task of c.tasks)
      rows.push([
        c.clientName,
        task.projectName,
        task.identifier ?? '',
        task.title,
        formatWorked(task.ms),
      ])
  return toCsv(rows)
}

const { copied: csvCopied, copy } = useCopyFeedback()
function copyCsv() {
  copy(reportCsv())
}

// project subline is hidden by default; toggled on-screen (CSV always keeps it)
const showProjects = ref(false)

// task info sidebar (reused from the Tasks page)
const drawerTaskId = ref<string | null>(null)
const drawerTask = computed(() =>
  drawerTaskId.value ? (tasks.lookup.get(drawerTaskId.value) ?? null) : null,
)
function openTaskDrawer(taskId: string) {
  drawerTaskId.value = taskId
}

const scopeClient = computed(() =>
  scopeClientId.value ? (clients.lookup.get(scopeClientId.value) ?? null) : null,
)
const scopeName = computed(() => scopeClient.value?.name ?? t('report.allClients'))

const crumbs = computed(() => {
  const base = scopeClient.value
    ? [
        { label: t('nav.clients'), to: '/clients', inTitleBar: true },
        { label: scopeClient.value.name, to: '/', inTitleBar: true },
        { label: t('nav.dashboard'), to: '/client' },
      ]
    : [{ label: t('nav.dashboard'), to: '/dashboard' }]
  return [...base, { label: monthLabel.value }]
})

useBreadcrumbs(crumbs)

// Desktop only: the Lexware API key lives in the OS credential store, which the
// browser build has no access to.
const canInvoice = isTauri()

// Which card's export is open. The report is carried rather than looked up
// again, so the modal bills exactly the numbers that were on screen.
const invoicing = ref<ClientReport | null>(null)

const invoicingClient = computed(() =>
  invoicing.value ? (clients.lookup.get(invoicing.value.clientId) ?? null) : null,
)
</script>

<template>
  <section class="page stack">
    <header class="rep-head">
      <div class="rep-title">
        <h1>{{ monthLabel }}</h1>
        <span class="muted">{{ scopeName }}</span>
      </div>
      <div class="rep-actions">
        <template v-if="report.length">
          <label class="toggle-projects">
            <input v-model="showProjects" type="checkbox" data-test="toggle-projects" />
            {{ $t('report.showProject') }}
          </label>
          <button type="button" class="csv-btn" data-test="copy-csv" @click="copyCsv">
            <component :is="csvCopied ? Check : Copy" :size="15" />
            {{ csvCopied ? $t('report.csvCopied') : $t('report.copyCsv') }}
          </button>
        </template>
        <!-- always offered, including on an empty month: the flexible report is
             where you go to widen the range when this one shows nothing -->
        <button type="button" class="csv-btn" data-test="open-flexible" @click="openFlexibleReport">
          <SlidersHorizontal :size="15" />
          {{ $t('report.openFlexible') }}
        </button>
      </div>
    </header>

    <p v-if="report.length === 0" class="card muted" data-test="report-empty">
      {{ $t('report.empty') }}
    </p>

    <MonthReportCard
      v-for="c in report"
      :key="c.clientId"
      :report="c"
      :show-projects="showProjects"
      :can-invoice="canInvoice"
      :format-worked="formatWorked"
      @invoice="invoicing = c"
      @open-task="openTaskDrawer"
      @cycle-format="cycleWorkedFormat"
    />

    <TaskDrawer v-if="drawerTask" :task="drawerTask" @close="drawerTaskId = null" />
    <InvoiceExportModal
      v-if="invoicing && invoicingClient"
      :report="invoicing"
      :client="invoicingClient"
      :month-key="monthKey"
      @close="invoicing = null"
    />
  </section>
</template>

<style scoped>
.rep-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}
.rep-title {
  display: flex;
  align-items: baseline;
  gap: var(--space-3);
  min-width: 0;
}
.rep-head h1 {
  margin: 0;
}
.rep-actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-4);
}
.toggle-projects {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  font-size: 0.85rem;
  color: var(--text-muted);
  cursor: pointer;
  white-space: nowrap;
}
.csv-btn {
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
  font-weight: 600;
  cursor: pointer;
}
.csv-btn:hover {
  background: var(--surface-hover);
}
/* Phone (PHONE_MAX_WIDTH): the title and the actions shared one line, so the
   month ran into the client name and the buttons ran off the screen. The
   title gets its own line and the actions wrap below it. */
@media (max-width: 640px) {
  .rep-head {
    flex-direction: column;
    align-items: stretch;
  }
  .rep-title {
    flex-wrap: wrap;
  }
  .rep-actions {
    flex-wrap: wrap;
    gap: var(--space-2) var(--space-3);
  }
  .csv-btn {
    min-height: 44px;
  }
}
</style>
