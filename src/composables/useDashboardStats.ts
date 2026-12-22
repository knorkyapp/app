import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { getRepository } from '@/storage'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useClientsStore } from '@/stores/clients'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useSettingsStore } from '@/stores/settings'
import { useSyncedChange } from '@/composables/useSyncedChange'
import { computeDashboardTotals, type DashboardStats, type EntryOwner } from '@/utils/clientStats'
import { dailyTotalsMs, localDateKey } from '@/utils/contributions'
import { dayTaskTotals } from '@/utils/dayTasks'
import { buildMonthReport, type ClientReport, type TaskMeta } from '@/utils/monthReport'
import { buildTimesheet, type Timesheet } from '@/utils/timesheet'
import { effectiveCurrency, effectiveRateCents } from '@/utils/report/rate'
import { ancestryResolves } from '@/utils/report/meta'
import type { EntryMeta } from '@/utils/report/types'
import { buildCalendarEvents, type CalEvent } from '@/utils/calendarEvents'
import {
  summarizeRange,
  type RangeSummary,
  type SpanOwner,
  type WorkedSpan,
} from '@/utils/calendarSummary'
import type { DateRange, TimeEntry } from '@/domain/types'
import type { WeekStart } from '@/utils/formatLocale'
import { useTimerStore } from '@/stores/timer'
import { useElapsed } from '@/composables/useElapsed'
import { weekRange, monthRange, finishedMsInRange, type Range } from '@/utils/workGoal'
import { clockNow } from '@/utils/clock'
import { projectInScope, type ReportScope } from '@/utils/reportScope'

/** A task the user worked on during a given day, with that day's total. */
export interface DayTaskRow {
  taskId: string
  title: string
  ms: number
}

/** Every entry there is. */
export const ALL_TIME: DateRange = {
  from: '1970-01-01T00:00:00.000Z',
  to: '2999-12-31T00:00:00.000Z',
}

/**
 * The entries this month's and this week's figures need, and everything after:
 * the month that begins while the app is open is then in it too.
 */
export function currentRange(now: Date, weekStart: WeekStart): DateRange {
  const from = Math.min(monthRange(now).fromMs, weekRange(now, weekStart).fromMs)
  return { from: new Date(from).toISOString(), to: ALL_TIME.to }
}

/**
 * What a goal card needs: folded, this month and week; expanded, everything,
 * as its month plan goes back to any month.
 */
export function goalCardRange(expanded: boolean, weekStart: WeekStart): DateRange {
  return expanded ? ALL_TIME : currentRange(new Date(clockNow()), weekStart)
}

/** The entries of a local month ("YYYY-MM"); every entry for a key that is no month. */
export function rangeOfMonth(monthKey: string): DateRange {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(monthKey)
  if (!match) return ALL_TIME
  const { fromMs, toMs } = monthRange(new Date(Number(match[1]), Number(match[2]) - 1, 1))
  return { from: new Date(fromMs).toISOString(), to: new Date(toMs).toISOString() }
}

/**
 * Reactive report stats for a scope: a workspace, client and/or project, or
 * everything (`ALL_SCOPE`). Powers the Reports page and the per-client widgets
 * (`clientScope(id)`).
 *
 * `range` says which entries to read, by when they start: a page that shows one
 * month reads that month, not years. Every figure counts only what was read, so
 * `stats.totalMs`, `daily` and the rest are all-time only without it. A
 * range that changes is read anew; until it is in, the figures stay.
 */
export function useDashboardStats(
  scope: () => ReportScope,
  range: () => DateRange = () => ALL_TIME,
) {
  const projects = useProjectsStore()
  const tasks = useTasksStore()
  const { t } = useI18n()
  const clients = useClientsStore()
  const workspaces = useWorkspacesStore()
  const taskLinks = useTaskLinksStore()
  const settings = useSettingsStore()
  // replaced as a whole, never changed in place: thousands of rows need no proxies
  const entries = shallowRef<TimeEntry[]>([])
  // true once the first read is in, so a page can wait for its figures
  const loaded = ref(false)

  const timer = useTimerStore()
  // rAF "now" that only advances while a timer runs (mirrors the pill); drives
  // live goal progress. Stable Date.now() when idle.
  const { elapsedMs } = useElapsed(() => (timer.runningEntries.length ? 0 : null))
  const now = computed(() => {
    void elapsedMs.value
    return clockNow()
  })

  // A task's project, client and workspace, as the report engine sees them.
  // Same ancestor rule as `buildMetaIndex`: a deleted client or workspace
  // drops the task here too, or this page and `/reports/[month]` with its
  // Lexware export would price time the flexible report treats as unresolved.
  const entryMetaOf = (taskId: string): EntryMeta | undefined => {
    const task = tasks.lookup.get(taskId)
    if (!task) return undefined
    const project = projects.lookup.get(task.projectId) ?? null
    const client = project?.clientId ? (clients.lookup.get(project.clientId) ?? null) : null
    const workspace = project ? (workspaces.lookup.get(project.workspaceId) ?? null) : null
    if (!ancestryResolves(project, client, workspace)) return undefined
    // tags play no part in rate or currency resolution, so an empty list
    // changes nothing here
    return {
      task,
      project,
      client,
      workspace,
      tags: [],
      billable: task.billable,
      identifier: taskLinks.linkFor(taskId)?.identifier ?? null,
    }
  }

  // Rate and currency go through the report engine's resolvers (task →
  // project → client → workspace), not a local fallback chain: this page and
  // the reports show money for the same time, and must not disagree.
  const ownerOf = (taskId: string): EntryOwner | undefined => {
    const meta = entryMetaOf(taskId)
    if (!meta) return undefined
    return {
      clientId: meta.client?.id ?? null,
      // a non-billable task's time earns nothing, as in the Reports page
      rateCents: meta.billable ? effectiveRateCents(meta) : 0,
      currency: effectiveCurrency(meta),
    }
  }

  // does this task's time count in the scope?
  const keep = (taskId: string): boolean => {
    const task = tasks.lookup.get(taskId)
    return projectInScope(scope(), task ? projects.lookup.get(task.projectId) : undefined)
  }

  // tracked ms (finished + live running) in the scope within `range`
  function trackedInRange(range: Range): number {
    let ms = finishedMsInRange(entries.value, keep, range)
    for (const e of timer.runningEntries) {
      if (!keep(e.taskId)) continue
      const s = Date.parse(e.startTime)
      if (s < range.fromMs || s >= range.toMs) continue
      ms += timer.liveCreditedFor(e.id, now.value)
    }
    return ms
  }

  const weekMs = computed(() => trackedInRange(weekRange(new Date(now.value), settings.weekStart)))
  const monthMs = computed(() => trackedInRange(monthRange(new Date(now.value))))

  const stats = computed<DashboardStats>(() => {
    const filter = scope().clientId
    const totals = computeDashboardTotals(entries.value, ownerOf, keep)
    const currency = filter
      ? (clients.lookup.get(filter)?.currency ?? 'EUR')
      : (clients.lookup.values().next().value?.currency ?? 'EUR')
    return { ...totals, currency }
  })

  // Tracked time per local day (the same scope) for the
  // heatmap and the month plan. A running timer is credited live to the day it
  // started on, exactly as weekMs/monthMs already do — otherwise today's
  // total would stand still until the timer stops while the month total moves.
  const daily = computed(() => {
    const finished = dailyTotalsMs(entries.value, keep)
    const live = new Map(finished)
    for (const e of timer.runningEntries) {
      if (!keep(e.taskId)) continue
      const key = localDateKey(new Date(e.startTime))
      live.set(key, (live.get(key) ?? 0) + timer.liveCreditedFor(e.id, now.value))
    }
    return live
  })

  // tasks worked on a given local day ("YYYY-MM-DD"), same scope,
  // enriched with each task's current title; longest-first.
  function tasksForDay(dateKey: string): DayTaskRow[] {
    return dayTaskTotals(entries.value, dateKey, keep).map((row) => ({
      ...row,
      title: tasks.lookup.get(row.taskId)?.title ?? '—',
    }))
  }

  // finished tracked sessions as calendar events (same scope)
  const calendarEvents = computed<CalEvent[]>(() => {
    return buildCalendarEvents(
      entries.value,
      keep,
      (id) => tasks.lookup.get(id)?.title ?? t('common.unnamedTask'),
      (id) => {
        const task = tasks.lookup.get(id)
        return task ? projects.lookup.get(task.projectId)?.color : undefined
      },
    )
  })

  // What the week, day or month on the calendar adds up to (same client
  // scope): the time, each project's share and the money. A running timer
  // counts live, as in `daily`, so the day headings and this agree.
  const spanOwnerOf = (taskId: string): SpanOwner | undefined => {
    const task = tasks.lookup.get(taskId)
    if (!task) return undefined
    const owner = ownerOf(taskId)
    return {
      projectId: task.projectId,
      rateCents: owner?.rateCents ?? 0,
      currency: owner?.currency ?? null,
    }
  }
  function rangeSummary(range: Range): RangeSummary {
    const spans: WorkedSpan[] = []
    for (const e of entries.value) {
      if (e.endTime === null || !keep(e.taskId)) continue
      spans.push({ taskId: e.taskId, startMs: Date.parse(e.startTime), ms: e.durationMs })
    }
    for (const e of timer.runningEntries) {
      if (!keep(e.taskId)) continue
      spans.push({
        taskId: e.taskId,
        startMs: Date.parse(e.startTime),
        ms: timer.liveCreditedFor(e.id, now.value),
      })
    }
    return summarizeRange(spans, range, spanOwnerOf)
  }

  // grouped task report for a given local month ("YYYY-MM"), same client;
  // one table per client, tasks aggregated + longest-first.
  //
  // Rates and currency go through the report engine's resolvers rather than a
  // local fallback chain: this page and /report show money for the same month,
  // so a second implementation here would let them disagree.
  function reportMetaOf(taskId: string): TaskMeta | undefined {
    const meta = entryMetaOf(taskId)
    // a project without a client has no place in a report grouped by client
    if (!meta?.client) return undefined
    const { task, project, client } = meta
    return {
      clientId: client.id,
      clientName: client.name,
      clientColor: client.color,
      projectName: project?.name ?? '—',
      title: task.title,
      // external issue id (Linear/GitHub), billed as the invoice item number
      identifier: meta.identifier,
      rateCents: effectiveRateCents(meta),
      currency: effectiveCurrency(meta),
      billable: meta.billable,
    }
  }

  function monthReport(monthKey: string): ClientReport[] {
    return buildMonthReport(entries.value, monthKey, reportMetaOf, scope().clientId)
  }

  // one client's month as a timesheet, one row per day; counted like monthReport
  function timesheet(monthKey: string, clientId: string): Timesheet {
    return buildTimesheet(entries.value, monthKey, clientId, reportMetaOf)
  }

  // Reads can finish out of order: only the one started last is kept.
  let latestRead = 0

  async function readEntries() {
    const mine = ++latestRead
    try {
      const repo = await getRepository()
      const read = await repo.listEntries(range())
      if (mine === latestRead) entries.value = read
    } finally {
      if (mine === latestRead) loaded.value = true
    }
  }

  /** The entries, and the lists that say whose they are. */
  async function reload() {
    await Promise.all([
      projects.loadAll(),
      tasks.loadAll(),
      clients.loadAll(),
      workspaces.loadAll(),
      taskLinks.loadAll(),
      readEntries(),
    ])
  }

  onMounted(reload)

  // `entries` is fetched straight from the repository, not through a store
  // `reloadSynced` already refreshes on its own, as it does the lists — so
  // another device's change needs its own re-fetch here.
  useSyncedChange(['time_entries'], readEntries)
  watch(
    () => `${range().from}|${range().to}`,
    () => void readEntries(),
  )

  return {
    stats,
    daily,
    tasksForDay,
    monthReport,
    timesheet,
    calendarEvents,
    rangeSummary,
    weekMs,
    monthMs,
    loaded,
    reload,
  }
}
