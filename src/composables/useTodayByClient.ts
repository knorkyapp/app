import { computed, ref, type Ref } from 'vue'
import { getRepository } from '@/storage'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useTimerStore } from '@/stores/timer'
import { useViewStore } from '@/stores/view'
import { clockNow } from '@/utils/clock'
import {
  defaultWorkingDays,
  finishedMsInRange,
  monthDays,
  monthRange,
  todayGoals,
  type TodayGoal,
} from '@/utils/workGoal'
import type { TimeEntry } from '@/domain/types'

/** One task's time today, as the title bar's breakdown lists it. */
export interface TodayRow {
  taskId: string
  title: string
  ms: number
  known: boolean
  done: boolean
}

/** Today's tasks of one client, with the client's goals measured against today. */
export interface TodayClientGroup {
  /** `null` for tasks without a client, and for tasks this device cannot see. */
  clientId: string | null
  /** The client's name; `null` where there is no client to name. */
  name: string | null
  color: string | null
  ms: number
  rows: TodayRow[]
  goals: TodayGoal[]
}

/**
 * Today's per-task rows grouped by client, longest first and the tasks without
 * a client last. Each client carries its goals as today's share of them
 * (`todayGoals`), so the month so far is needed too: `refresh()` reads the
 * month's finished entries, and running timers are added live.
 */
export function useTodayByClient(rows: Ref<TodayRow[]>, now: Ref<number>) {
  const clients = useClientsStore()
  const projects = useProjectsStore()
  const tasks = useTasksStore()
  const timer = useTimerStore()
  const view = useViewStore()
  const monthEntries = ref<TimeEntry[]>([])

  const clientOf = (taskId: string): string | null => {
    const task = tasks.lookup.get(taskId)
    const project = task ? projects.lookup.get(task.projectId) : undefined
    return project?.clientId ?? null
  }

  /** The month's finished entries, and the stores the grouping reads. */
  async function refresh(): Promise<void> {
    const at = new Date(clockNow())
    const range = monthRange(at)
    const key = `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}`
    view.ensureWorkingDays(key, () => defaultWorkingDays(monthDays(at)))
    const [entries] = await Promise.all([
      (await getRepository()).listEntries({
        from: new Date(range.fromMs).toISOString(),
        to: new Date(range.toMs).toISOString(),
      }),
      projects.loadAll(),
      clients.loadAll(),
    ])
    monthEntries.value = entries
  }

  /** The client's time this month: finished entries plus its running timers. */
  function monthMsOf(clientId: string): number {
    const range = monthRange(new Date(now.value))
    const keep = (taskId: string) => clientOf(taskId) === clientId
    let ms = finishedMsInRange(monthEntries.value, keep, range)
    for (const e of timer.runningEntries) {
      const start = Date.parse(e.startTime)
      if (keep(e.taskId) && start >= range.fromMs && start < range.toMs) {
        ms += timer.liveCreditedFor(e.id, now.value)
      }
    }
    return ms
  }

  const groups = computed<TodayClientGroup[]>(() => {
    const byClient = new Map<string | null, TodayRow[]>()
    for (const row of rows.value) {
      const id = clientOf(row.taskId)
      // a client this device cannot see joins the tasks without one
      const key = id !== null && clients.lookup.has(id) ? id : null
      byClient.set(key, [...(byClient.get(key) ?? []), row])
    }
    const at = new Date(now.value)
    return [...byClient.entries()]
      .map(([clientId, clientRows]) => {
        const client = clientId !== null ? clients.lookup.get(clientId) : undefined
        const ms = clientRows.reduce((sum, r) => sum + r.ms, 0)
        const goals = client?.goals.length
          ? todayGoals(monthMsOf(client.id), ms, client.goals, view.workingDays, at)
          : []
        return {
          clientId: client ? client.id : null,
          name: client?.name ?? null,
          color: client?.color ?? null,
          ms,
          rows: clientRows,
          goals,
        }
      })
      .sort((a, b) => Number(a.clientId === null) - Number(b.clientId === null) || b.ms - a.ms)
  })

  return { groups, refresh }
}
