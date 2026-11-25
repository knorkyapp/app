import { computed, onMounted, ref, watch } from 'vue'
import { getRepository } from '@/storage'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useTagsStore } from '@/stores/tags'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useSyncStore } from '@/stores/sync'
import { useFormat } from '@/composables/useFormat'
import { clockNow } from '@/utils/clock'
import { buildMetaIndex } from '@/utils/report/meta'
import { buildReport } from '@/utils/report/buildReport'
import type { ReportResult } from '@/utils/report/types'
import type { DateRange, EntryQuery, TimeEntry } from '@/domain/types'
import type { ReportSource } from '../catalog/props'
import { previousPeriod, resolveRange } from './range'
import { filterByIssue } from './issueFilter'
import { filterByScope, useDashboardScope } from './dashboardScope'

function queryFor(source: ReportSource, range: DateRange): EntryQuery {
  return {
    ...range,
    clientIds: source.filter?.clientIds ?? [],
    projectIds: source.filter?.projectIds ?? [],
    tagIds: source.filter?.tagIds ?? [],
    billable: source.filter?.billable,
  }
}

/**
 * A widget's data: the report engine over the local entries, as the Reports
 * page computes it, for the range and filter the widget names. Read on the
 * device, so a widget works offline and signed out.
 *
 * With `withPrevious`, also the same span right before it, for a comparison.
 */
export function useReportSource(source: () => ReportSource, withPrevious = () => false) {
  const fmt = useFormat()
  const stores = {
    workspaces: useWorkspacesStore(),
    clients: useClientsStore(),
    projects: useProjectsStore(),
    tasks: useTasksStore(),
    tags: useTagsStore(),
    taskLinks: useTaskLinksStore(),
  }
  const sync = useSyncStore()

  const range = computed(() =>
    resolveRange(source().range, new Date(clockNow()), fmt.weekStart.value),
  )
  const before = computed(() => (withPrevious() ? previousPeriod(range.value) : null))

  const entries = ref<TimeEntry[]>([])
  const loaded = ref(false)
  let seq = 0

  async function reload(): Promise<void> {
    const mine = ++seq
    const from = before.value?.from ?? range.value.from
    const repo = await getRepository()
    const fetched = await repo.listEntries({ from, to: range.value.to })
    if (mine !== seq) return // a newer range asked meanwhile
    entries.value = fetched
    loaded.value = true
  }

  onMounted(async () => {
    await Promise.all([
      stores.workspaces.loadAll(),
      stores.clients.loadAll(),
      stores.projects.loadAll(),
      stores.tasks.loadAll(),
      stores.tags.loadAll(),
      stores.taskLinks.loadAll(),
    ])
  })
  watch([() => range.value.from, () => range.value.to, () => before.value?.from], reload, {
    immediate: true,
  })
  watch(() => sync.revision, reload)

  const index = computed(() =>
    buildMetaIndex({
      workspaces: [...stores.workspaces.lookup.values()],
      clients: [...stores.clients.lookup.values()],
      projects: [...stores.projects.lookup.values()],
      tasks: [...stores.tasks.lookup.values()],
      tags: [...stores.tags.lookup.values()],
      taskLinks: [...stores.taskLinks.byTask.values()].flat(),
    }),
  )

  // the dashboard page's own filter narrows every widget on it
  const pageScope = useDashboardScope()
  const scoped = computed(() =>
    pageScope ? filterByScope(entries.value, pageScope.value, index.value) : entries.value,
  )

  const run = (r: DateRange): ReportResult =>
    buildReport({
      entries: filterByIssue(scoped.value, stores.taskLinks.byTask, source().filter?.hasIssue),
      query: queryFor(source(), r),
      dimensions: [...source().groupBy],
      index: index.value,
      weekStart: fmt.weekStart.value,
    })

  const result = computed(() => run(range.value))
  const previous = computed(() => (before.value ? run(before.value) : null))

  return { result, previous, loaded, range }
}
