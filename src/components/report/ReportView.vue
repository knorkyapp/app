<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { getRepository } from '@/storage'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useTagsStore } from '@/stores/tags'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useReportQuery } from '@/composables/useReportQuery'
import { useFormat } from '@/composables/useFormat'
import { buildMetaIndex } from '@/utils/report/meta'
import { buildReport } from '@/utils/report/buildReport'
import { filterEntries } from '@/utils/report/filter'
import { NO_GROUP, UNTAGGED, bucketsFor } from '@/utils/report/group'
import type { ReportGroup } from '@/utils/report/types'
import type { DateRange, EntryQuery, GroupDimension, SavedView, TimeEntry } from '@/domain/types'
import type { ReportMode } from '@/composables/useReportQuery'
import ReportToolbar from '@/components/report/ReportToolbar.vue'
import ReportFilterBar from '@/components/report/ReportFilterBar.vue'
import ReportTotals from '@/components/report/ReportTotals.vue'
import ReportGroupTable from '@/components/report/ReportGroupTable.vue'
import ReportEntryTable from '@/components/report/ReportEntryTable.vue'
import SavedViewMenu from '@/components/report/SavedViewMenu.vue'
import { useSavedViewsStore } from '@/stores/savedViews'
import { useToastsStore } from '@/stores/toasts'
import { useSyncStore } from '@/stores/sync'
import { toOverviewCsv, toDetailedCsv, reportFileName } from '@/utils/report/exportCsv'
import type { CsvLabels } from '@/utils/report/exportCsv'
import { saveTextFile } from '@/utils/saveTextFile'

const { t } = useI18n()
const { state, apply } = useReportQuery()
const fmt = useFormat()

const workspaces = useWorkspacesStore()
const clients = useClientsStore()
const projects = useProjectsStore()
const tasks = useTasksStore()
const tags = useTagsStore()
const taskLinks = useTaskLinksStore()
const savedViews = useSavedViewsStore()
const toasts = useToastsStore()
const sync = useSyncStore()

// The unresolved-entries notice is derived from the meta index (built from
// these stores) matched against the loaded entries. If the entry fetch
// wins the race against the store loads, the view would briefly render with
// an empty index — every entry looks unresolvable — and flash a spurious
// data-integrity warning on what is meant to be a billing view. `loading`
// therefore gates on both: the store loads below and `reload()`.
const loadingLookups = ref(true)
onMounted(async () => {
  await Promise.all([
    workspaces.loadAll(),
    clients.loadAll(),
    projects.loadAll(),
    tasks.loadAll(),
    tags.loadAll(),
    taskLinks.loadAll(),
    savedViews.load(),
  ])
  loadingLookups.value = false
})

// Entries are loaded per the URL's date range only — never the whole history
// (see useDashboardStats, which is deliberately NOT reused here for that
// reason). filterEntries re-applies the rest of the query client-side.
const entries = ref<TimeEntry[]>([])
const loadingEntries = ref(true)
const loading = computed(() => loadingEntries.value || loadingLookups.value)

// A sequence number, not a boolean in-flight flag: the range can change
// again before the previous request resolves (e.g. two preset clicks in a
// row), and a stale response arriving after a newer one must be dropped
// rather than overwriting it with older data.
let requestSeq = 0
async function reload() {
  const seq = ++requestSeq
  loadingEntries.value = true
  const repo = await getRepository()
  const fetched = await repo.listEntries(state.value.query)
  if (seq !== requestSeq) return // superseded by a newer request; ignore
  entries.value = fetched
  loadingEntries.value = false
}

// Only the range actually needs a repository round trip (see the push-down
// contract in EntryQuery: adapters only narrow by from/to). Every other
// filter, the grouping and the mode are pure client-side operations over
// `entries` — watching the whole `state` here would re-fetch on each of
// those too, including once per keystroke in the text filter.
watch([() => state.value.query.from, () => state.value.query.to], reload, { immediate: true })

// `entries` is fetched straight from the repository (see the comment above),
// not through a store `reloadSynced` already refreshes on its own — so
// another device's change landing here needs its own re-fetch of the
// current range.
watch(() => sync.revision, reload)

const index = computed(() =>
  buildMetaIndex({
    workspaces: [...workspaces.lookup.values()],
    clients: [...clients.lookup.values()],
    projects: [...projects.lookup.values()],
    tasks: [...tasks.lookup.values()],
    tags: [...tags.lookup.values()],
    taskLinks: [...taskLinks.byTask.values()].flat(),
  }),
)

const result = computed(() =>
  buildReport({
    entries: entries.value,
    query: state.value.query,
    dimensions: state.value.dimensions,
    index: index.value,
    weekStart: fmt.weekStart.value,
  }),
)

// Sentinel keys are translated here, at the edge — the engine never renders text.
const groupLabel = (group: ReportGroup): string =>
  group.key === NO_GROUP
    ? t('report.none')
    : group.key === UNTAGGED
      ? t('report.untagged')
      : group.label

// Grouping by tag fans an entry out across every tag its task carries, so the
// rows can legitimately sum to more than the total. Only worth flagging when
// that can actually happen: the tag dimension is active AND some task in the
// filtered set carries more than one tag.
const showTagFanOut = computed(() => {
  if (!state.value.dimensions.includes('tag')) return false
  const kept = filterEntries(entries.value, state.value.query, index.value)
  return kept.some((e) => (index.value.of(e.taskId)?.tags.length ?? 0) > 1)
})

// A second, independent cause of non-additive rows (see the comment on
// accumulate() in totals.ts): money is rounded once per group and once
// more for the totals row, so when a single task's own entries are split
// across more than one group the per-group amounts can legitimately sum to
// more than the total. That split can only happen along a temporal
// dimension (date/week/month) — client, project and task each put every
// entry of a given task in exactly one bucket, so only date/week/month can
// break a task's slice of time across rows.
const TEMPORAL_DIMENSIONS = ['date', 'week', 'month'] as const
const showTaskSpanNotice = computed(() => {
  const temporal = state.value.dimensions.filter((d): d is (typeof TEMPORAL_DIMENSIONS)[number] =>
    (TEMPORAL_DIMENSIONS as readonly GroupDimension[]).includes(d),
  )
  if (temporal.length === 0) return false
  const kept = filterEntries(entries.value, state.value.query, index.value)
  return temporal.some((dim) => {
    const firstBucketOf = new Map<string, string>() // taskId -> first bucket key seen
    for (const entry of kept) {
      const meta = index.value.of(entry.taskId)
      if (!meta) continue
      const key = bucketsFor(entry, meta, dim, fmt.weekStart.value)[0].key
      const prior = firstBucketOf.get(entry.taskId)
      if (prior !== undefined && prior !== key) return true
      firstBucketOf.set(entry.taskId, key)
    }
    return false
  })
})

// Totals (and the unresolved-entries notice they carry) are worth showing
// whenever there is anything to report — including a range where every entry
// turned out unresolved, which would otherwise render as a misleading "no
// tracked time" empty state.
const hasContent = computed(
  () => result.value.groups.length > 0 || result.value.unresolvedCount > 0,
)

// Every control is controlled from here: it proposes a replacement, this view
// merges it onto the current state and writes the whole thing back to the URL.
function onRangeUpdate(range: DateRange) {
  apply({ ...state.value.query, ...range }, state.value.dimensions, state.value.mode)
}
function onDimensionsUpdate(dimensions: GroupDimension[]) {
  apply(state.value.query, dimensions, state.value.mode)
}
function onModeUpdate(mode: ReportMode) {
  apply(state.value.query, state.value.dimensions, mode)
}
function onQueryUpdate(query: EntryQuery) {
  apply(query, state.value.dimensions, state.value.mode)
}
// Applying a saved view writes straight into the URL, exactly like every
// other control above, never into local state, or the applied view would
// stop being shareable/bookmarkable. It applies the view's own mode, not the
// one on screen: Overview and Detailed answer different questions, so a view
// saved in one must not open in the other.
function onApplyView(view: SavedView) {
  apply(view.query, view.groupBy, view.mode)
}

// Column headings are translated here, at the edge, so exportCsv itself stays
// free of vue-i18n (it's read by spreadsheets, not rendered by Vue).
const csvLabels = computed<CsvLabels>(() => ({
  group: t('report.group'),
  hours: t('report.hours'),
  billableHours: t('report.billableHours'),
  amount: t('report.amount'),
  date: t('report.date'),
  client: t('report.client'),
  project: t('report.project'),
  task: t('report.task'),
  identifier: t('report.identifier'),
  note: t('report.note'),
}))

// The CSV shape follows the current mode: overview exports the grouped
// totals, detailed exports the flat per-entry list — the same split the view
// already renders. `saveTextFile` returning false means the user cancelled
// the native dialog, which is not a failure and must not toast one.
async function onExport() {
  const csv =
    state.value.mode === 'detailed'
      ? toDetailedCsv(detailedEntries.value, index.value, csvLabels.value)
      : toOverviewCsv(result.value, csvLabels.value, groupLabel)
  try {
    const saved = await saveTextFile(csv, reportFileName(state.value.query))
    if (saved) toasts.show({ message: t('report.exportDone') })
  } catch (e) {
    toasts.show({ message: t('report.exportFailed', { error: (e as Error).message }) })
  }
}

// Detailed mode: the same filtered set as the totals above, flattened to rows.
// Read-only on purpose: the only editor, EditTimeModal, edits a task's *today*
// total rather than a specific past entry, so wiring it to a row here would
// silently retarget whatever the user thinks they're changing. An edit
// affordance needs a real per-entry editor behind it.
const detailedEntries = computed(() => filterEntries(entries.value, state.value.query, index.value))
</script>

<template>
  <!-- Rendered both as the body of /report and inside the side panel, so it
       owns no page chrome: no title, no padding of its own. Its whole state
       lives in the URL query, which is what lets the two placements agree and
       lets the panel hand off to the full page without carrying anything. -->
  <div class="report-view stack">
    <SavedViewMenu
      :query="state.query"
      :dimensions="state.dimensions"
      :mode="state.mode"
      @apply="onApplyView"
    />
    <ReportToolbar
      :range="{ from: state.query.from, to: state.query.to }"
      :dimensions="state.dimensions"
      :mode="state.mode"
      @update:range="onRangeUpdate"
      @update:dimensions="onDimensionsUpdate"
      @update:mode="onModeUpdate"
      @export="onExport"
    />
    <ReportFilterBar :query="state.query" @update:query="onQueryUpdate" />

    <p v-if="loading" class="muted" data-test="report-loading">{{ $t('report.loading') }}</p>
    <template v-else-if="state.mode === 'detailed'">
      <!-- Dropping rows from a billing report silently is not
           acceptable. filterEntries drops entries whose task can't be
           resolved (and toDetailedCsv skips them again on export) — this
           notice is the only signal the user gets, so it must show here
           too, not just in Overview. -->
      <ReportTotals
        v-if="hasContent"
        :totals="result.totals"
        :unresolved-count="result.unresolvedCount"
      />
      <ReportEntryTable :entries="detailedEntries" :index="index" />
    </template>
    <template v-else>
      <template v-if="hasContent">
        <ReportTotals :totals="result.totals" :unresolved-count="result.unresolvedCount" />

        <table v-if="result.groups.length" class="card report-table">
          <thead>
            <tr>
              <th>{{ $t('report.group') }}</th>
              <th class="num">{{ $t('report.hours') }}</th>
              <th class="num">{{ $t('report.billableHours') }}</th>
              <th class="num">{{ $t('report.amount') }}</th>
            </tr>
          </thead>
          <tbody>
            <ReportGroupTable :groups="result.groups" :label="groupLabel" />
          </tbody>
        </table>

        <p v-if="showTagFanOut" class="muted" data-test="tag-fan-out">
          {{ $t('report.tagFanOut') }}
        </p>
        <p v-if="showTaskSpanNotice" class="muted" data-test="task-span-note">
          {{ $t('report.taskSpanNote') }}
        </p>
      </template>

      <p v-else class="card muted" data-test="report-empty">
        {{ $t('report.overviewEmpty') }}
      </p>
    </template>
  </div>
</template>

<style scoped>
.report-table {
  width: 100%;
  border-collapse: collapse;
}
.report-table th,
.report-table :deep(td) {
  text-align: left;
  padding: var(--space-2) var(--space-1);
  border-bottom: 1px solid var(--border);
}
.report-table thead th {
  font-size: 0.8rem;
  color: var(--text-muted);
  font-weight: 600;
}
.report-table th.num,
.report-table :deep(td.num) {
  text-align: right;
}
</style>
