import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { getRepository } from '@/storage'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useClientsStore } from '@/stores/clients'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'
import { computeDashboardTotals, type DashboardStats, type EntryOwner } from '@/utils/clientStats'
import { dailyTotalsMs, localDateKey } from '@/utils/contributions'
import { dayTaskTotals } from '@/utils/dayTasks'
import { buildMonthReport, type ClientReport, type TaskMeta } from '@/utils/monthReport'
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
import type { TimeEntry } from '@/domain/types'
import { useTimerStore } from '@/stores/timer'
import { useElapsed } from '@/composables/useElapsed'
import { weekRange, monthRange, finishedMsInRange, type Range } from '@/utils/workGoal'
import { clockNow } from '@/utils/clock'

/** A task the user worked on during a given day, with that day's total. */
export interface DayTaskRow {
  taskId: string
  title: string
  ms: number
}

/**
 * Reactive dashboard stats. `clientId()` returns the client to filter by,
 * or `null` to aggregate across all clients. Powers both the global Dashboard
 * (null) and the per-client Dashboard / compact widgets (a client id).
 */
export function useDashboardStats(clientId: () => string | null) {
  const projects = useProjectsStore()
  const tasks = useTasksStore()
  const { t } = useI18n()
  const clients = useClientsStore()
  const workspaces = useWorkspacesStore()
  const taskLinks = useTaskLinksStore()
  const settings = useSettingsStore()
  const sync = useSyncStore()
  const entries = ref<TimeEntry[]>([])

  const timer = useTimerStore()
  // rAF "now" that only advances while a timer runs (mirrors the pill); drives
  // live goal progress. Stable Date.now() when idle.
  const { elapsedMs } = useElapsed(() => (timer.runningEntries.length ? 0 : null))
  const now = computed(() => {
    void elapsedMs.value
    return clockNow()
  })

  const ownerOf = (taskId: string): EntryOwner | undefined => {
    const task = tasks.lookup.get(taskId)
    const cid = task ? projects.lookup.get(task.projectId)?.clientId : undefined
    if (!cid) return undefined
    // use the rate frozen on the task; fall back to the client's current rate
    // for tasks created before a rate existed (or imported tasks)
    const rateCents = task?.hourlyRateCents ?? clients.lookup.get(cid)?.hourlyRateCents ?? 0
    return { clientId: cid, rateCents }
  }

  // tracked ms (finished + live running) for the scoped client within `range`
  function trackedInRange(range: Range): number {
    const filter = clientId()
    const keep = (taskId: string) => filter === null || ownerOf(taskId)?.clientId === filter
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
    const filter = clientId()
    const totals = computeDashboardTotals(entries.value, ownerOf, filter)
    const currency = filter
      ? (clients.lookup.get(filter)?.currency ?? 'EUR')
      : (clients.lookup.values().next().value?.currency ?? 'EUR')
    return { ...totals, currency }
  })

  // Tracked time per local day (respecting the same client filter) for the
  // heatmap and the month plan. A running timer is credited live to the day it
  // started on, exactly as weekMs/monthMs already do — otherwise today's
  // total would stand still until the timer stops while the month total moves.
  const daily = computed(() => {
    const filter = clientId()
    const keep = (taskId: string) => filter === null || ownerOf(taskId)?.clientId === filter
    const finished = dailyTotalsMs(entries.value, keep)
    const live = new Map(finished)
    for (const e of timer.runningEntries) {
      if (!keep(e.taskId)) continue
      const key = localDateKey(new Date(e.startTime))
      live.set(key, (live.get(key) ?? 0) + timer.liveCreditedFor(e.id, now.value))
    }
    return live
  })

  // tasks worked on a given local day ("YYYY-MM-DD"), same client filter,
  // enriched with each task's current title; longest-first.
  function tasksForDay(dateKey: string): DayTaskRow[] {
    const filter = clientId()
    const keep = (taskId: string) => filter === null || ownerOf(taskId)?.clientId === filter
    return dayTaskTotals(entries.value, dateKey, keep).map((row) => ({
      ...row,
      title: tasks.lookup.get(row.taskId)?.title ?? '—',
    }))
  }

  // finished tracked sessions as calendar events (same client scope)
  const calendarEvents = computed<CalEvent[]>(() => {
    const filter = clientId()
    const keep = (taskId: string) => filter === null || ownerOf(taskId)?.clientId === filter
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
      currency: owner ? (clients.lookup.get(owner.clientId)?.currency ?? null) : null,
    }
  }
  function rangeSummary(range: Range): RangeSummary {
    const filter = clientId()
    const keep = (taskId: string) => filter === null || ownerOf(taskId)?.clientId === filter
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

  // grouped task report for a given local month ("YYYY-MM"), same client scope;
  // one table per client, tasks aggregated + longest-first.
  //
  // Rates and currency go through the report engine's resolvers rather than a
  // local fallback chain: this page and /report show money for the same month,
  // so a second implementation here would let them disagree.
  function monthReport(monthKey: string): ClientReport[] {
    const metaOf = (taskId: string): TaskMeta | undefined => {
      const task = tasks.lookup.get(taskId)
      if (!task) return undefined
      const project = projects.lookup.get(task.projectId) ?? null
      const cid = project?.clientId
      if (!cid) return undefined
      const client = clients.lookup.get(cid) ?? null
      const workspace = project ? (workspaces.lookup.get(project.workspaceId) ?? null) : null
      // Same ancestor rule as `buildMetaIndex`: a deleted client or workspace
      // must drop the task here too, or `/report/[month]` and its Lexware
      // export would bill time the flexible report already treats as
      // unresolved. `cid` being falsy (no client at all) already returned
      // above — that is this function's own grouping rule, not part of the
      // shared ancestor check.
      if (!ancestryResolves(project, client, workspace)) return undefined
      // tags play no part in rate or currency resolution, so an empty list
      // changes nothing here
      const meta: EntryMeta = {
        task,
        project,
        client,
        workspace,
        tags: [],
        billable: task.billable,
        identifier: taskLinks.linkFor(taskId)?.identifier ?? null,
      }
      return {
        clientId: cid,
        clientName: client?.name ?? '—',
        clientColor: client?.color ?? '#888',
        projectName: project?.name ?? '—',
        title: task.title,
        // external issue id (Linear/GitHub), billed as the invoice item number
        identifier: meta.identifier,
        rateCents: effectiveRateCents(meta),
        currency: effectiveCurrency(meta),
      }
    }
    return buildMonthReport(entries.value, monthKey, metaOf, clientId())
  }

  async function reload() {
    const repo = await getRepository()
    await Promise.all([
      projects.loadAll(),
      tasks.loadAll(),
      clients.loadAll(),
      workspaces.loadAll(),
      taskLinks.loadAll(),
    ])
    entries.value = await repo.listEntries({
      from: '1970-01-01T00:00:00.000Z',
      to: '2999-12-31T00:00:00.000Z',
    })
  }

  onMounted(reload)

  // `entries` is fetched straight from the repository, not through a store
  // `reloadSynced` already refreshes on its own — so another device's change
  // needs its own re-fetch here.
  watch(() => sync.revision, reload)

  return {
    stats,
    daily,
    tasksForDay,
    monthReport,
    calendarEvents,
    rangeSummary,
    weekMs,
    monthMs,
    reload,
  }
}
