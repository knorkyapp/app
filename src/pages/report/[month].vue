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
import { Repeat, Copy, Check, SlidersHorizontal, FileText } from '@lucide/vue'
import { formatDuration } from '@/utils/duration'
import { useFormat } from '@/composables/useFormat'
import { toCsv } from '@/utils/csv'
import { useCopyFeedback } from '@/composables/useCopyFeedback'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import CopyButton from '@/components/CopyButton.vue'
import TaskDrawer from '@/components/TaskDrawer.vue'
import { isTauri } from '@/storage'
import InvoiceExportModal from '@/components/report/InvoiceExportModal.vue'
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

const monthLabel = computed(() => {
  const [y, m] = monthKey.value.split('-').map(Number)
  if (!y || !m) return monthKey.value
  return new Intl.DateTimeFormat(settings.locale, { month: 'long', year: 'numeric' }).format(
    new Date(y, m - 1, 1),
  )
})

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
        { label: t('nav.clients'), to: '/clients' },
        { label: scopeClient.value.name, to: '/' },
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

    <div v-for="c in report" :key="c.clientId" class="card stack" data-test="report-table">
      <div class="cust-row">
        <h2 class="cust">
          <span class="dot" :style="{ background: c.clientColor }" />
          {{ c.clientName }}
        </h2>
        <button
          v-if="canInvoice"
          type="button"
          class="csv-btn"
          data-test="create-invoice"
          @click="invoicing = c"
        >
          <FileText :size="15" />
          {{ $t('invoice.createInvoice') }}
        </button>
      </div>
      <table class="report">
        <thead>
          <tr>
            <th class="pos">#</th>
            <th>{{ $t('report.task') }}</th>
            <th class="num">
              <button
                type="button"
                class="col-toggle"
                :title="$t('report.cycleFormat')"
                data-test="worked-header"
                @click="cycleWorkedFormat"
              >
                {{ $t('report.worked') }}
                <Repeat class="toggle-icon" :size="12" />
              </button>
            </th>
            <th class="num">{{ $t('report.amount') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, i) in c.tasks" :key="row.taskId" data-test="report-row">
            <td class="pos" data-test="report-pos">{{ i + 1 }}</td>
            <td>
              <div class="task-cell">
                <div v-if="row.identifier" class="ident-cell" data-test="report-issue">
                  <CopyButton :text="row.identifier" :label="$t('report.copyIssue')" />
                  <span class="ident-value">{{ row.identifier }}</span>
                </div>
                <div class="title-cell">
                  <CopyButton :text="row.title" :label="$t('report.copyTask')" />
                  <button
                    type="button"
                    class="task-title"
                    data-test="report-task-open"
                    @click="openTaskDrawer(row.taskId)"
                  >
                    {{ row.title }}
                  </button>
                </div>
                <div v-if="showProjects" class="proj muted">{{ row.projectName }}</div>
              </div>
            </td>
            <td class="num">
              <span class="worked-cell">
                <span class="worked-value" data-test="worked-value">{{
                  formatWorked(row.ms)
                }}</span>
                <CopyButton :text="formatWorked(row.ms)" :label="$t('report.copyWorked')" />
              </span>
            </td>
            <td class="num money" data-test="report-row-amount">
              <span class="amount-cell">
                <span data-test="amount-value">{{ fmt.money(row.earnedCents, c.currency) }}</span>
                <CopyButton
                  :text="fmt.money(row.earnedCents, c.currency)"
                  :label="$t('report.copyAmount')"
                />
              </span>
            </td>
          </tr>
        </tbody>
        <tfoot>
          <tr>
            <th colspan="2">{{ $t('report.total') }}</th>
            <th class="num">
              <span class="worked-value total-value" data-test="report-total">
                {{ formatWorked(c.ms) }}
              </span>
            </th>
            <th class="num money total-value" data-test="report-earned">
              {{ fmt.money(c.earnedCents, c.currency) }}
            </th>
          </tr>
        </tfoot>
      </table>
    </div>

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
.cust-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}
.cust {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: 1rem;
  margin: 0;
}
.dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  flex: none;
}
.report {
  width: 100%;
  border-collapse: collapse;
}
.report th,
.report td {
  text-align: left;
  padding: var(--space-2) var(--space-1);
  border-bottom: 1px solid var(--border);
}
.report thead th {
  font-size: 0.8rem;
  color: var(--text-muted);
  font-weight: 600;
}
.report .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.report .pos {
  width: 1%;
  text-align: right;
  padding-right: var(--space-3);
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
/* Copy icons stay hidden until their row is hovered (or the button itself is
   keyboard-focused), but keep their box so the columns never shift. */
.report tbody :deep(.copy) {
  opacity: 0;
  transition: opacity 0.12s ease;
}
.report tbody tr:hover :deep(.copy),
.report tbody :deep(.copy:focus-visible) {
  opacity: 1;
}
/* Issue id and task title are stacked lines, each led by its own copy button.
   The buttons share one column at the left edge, so the two values line up and
   the icon you press sits next to the value it copies. */
.task-cell {
  --copy-w: 24px; /* CopyButton's box, which the project subline indents past */
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
}
.ident-cell,
.title-cell {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}
.ident-value {
  font-size: 0.78rem;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}
.task-title {
  display: block;
  padding: 0;
  background: none;
  border: none;
  font: inherit;
  font-size: 0.85rem;
  font-weight: 500;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.task-title:hover {
  color: var(--primary);
  text-decoration: underline;
}
.proj {
  font-size: 0.8rem;
  /* clears the copy column so the subline hangs under the title, not the icon */
  padding-left: calc(var(--copy-w) + var(--space-1));
}
.worked-cell,
.amount-cell {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  justify-content: flex-end;
}
.worked-value {
  font-variant-numeric: tabular-nums;
}
/* the column header is the only control that cycles the time format */
.col-toggle {
  background: none;
  border: none;
  padding: 0;
  margin: 0;
  font: inherit;
  cursor: pointer;
  border-radius: var(--radius-sm);
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  font-size: 0.8rem;
  color: var(--text-muted);
  font-weight: 600;
}
.toggle-icon {
  flex: none;
  opacity: 0.7;
}
.col-toggle:hover {
  color: var(--primary);
}
.total-value {
  font-weight: 700;
}
.report td.money {
  color: var(--text-muted);
}
.report tfoot th.money {
  color: var(--text);
}
.report tfoot th {
  font-weight: 700;
  border-bottom: none;
  padding-top: var(--space-3);
}
</style>
