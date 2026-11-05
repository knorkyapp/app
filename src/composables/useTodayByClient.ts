import { computed, ref, type Ref } from 'vue'
import { getRepository } from '@/storage'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useTimerStore } from '@/stores/timer'
import { useWorkingDaysStore } from '@/stores/workingDays'
import { clockNow } from '@/utils/clock'
import { isDefaultProject } from '@/domain/defaultProject'
import {
  finishedMsInRange,
  monthKeyOf,
  monthRange,
  todayGoals,
  type TodayGoal,
} from '@/utils/workGoal'
import type { Client, Project, TimeEntry } from '@/domain/types'

/** One task's time today, as the title bar's breakdown lists it. */
export interface TodayRow {
  taskId: string
  title: string
  ms: number
  known: boolean
  done: boolean
}

/** Today's tasks of one project of a client. */
export interface TodayProjectBlock {
  projectId: string
  name: string
  color: string
  ms: number
  rows: TodayRow[]
}

/**
 * One heading in the day's breakdown: a client with its projects, a project
 * without a client, or (no ids, no name) tasks this device cannot place.
 */
export interface TodayClientGroup {
  key: string
  /** `null` for tasks this device cannot place. */
  workspaceId: string | null
  clientId: string | null
  /** Set when the heading is a project that has no client. */
  projectId: string | null
  name: string | null
  color: string | null
  ms: number
  /** Tasks directly under the heading: a loose project's, or a client's without a project. */
  rows: TodayRow[]
  projects: TodayProjectBlock[]
  goals: TodayGoal[]
}

/** One workspace's headings in the day's breakdown, with its switch. */
export interface TodayWorkspaceSection {
  key: string
  /** Set when the workspace can be named and switched. */
  workspaceId: string | null
  name: string | null
  marked: boolean
  groups: TodayClientGroup[]
}

const sumMs = (rows: TodayRow[]) => rows.reduce((sum, r) => sum + r.ms, 0)

/**
 * Today's per-task rows under the client or project they belong to: clients
 * first, then projects without a client, each longest first. Each client carries its goals
 * as today's share of them (`todayGoals`), so the month so far is needed too:
 * `refresh()` reads the month's finished entries, and running timers are added
 * live.
 */
export function useTodayByClient(rows: Ref<TodayRow[]>, now: Ref<number>) {
  const clients = useClientsStore()
  const projects = useProjectsStore()
  const tasks = useTasksStore()
  const workspaces = useWorkspacesStore()
  const timer = useTimerStore()
  const workingDays = useWorkingDaysStore()
  const monthEntries = ref<TimeEntry[]>([])

  const projectOf = (taskId: string): Project | undefined => {
    const task = tasks.lookup.get(taskId)
    return task ? projects.lookup.get(task.projectId) : undefined
  }

  /** A client this device cannot see counts as no client. */
  const clientOfProject = (project: Project | undefined): Client | undefined =>
    project?.clientId ? clients.lookup.get(project.clientId) : undefined

  const clientOf = (taskId: string): string | null => clientOfProject(projectOf(taskId))?.id ?? null

  /** A client's own place for loose tasks means nothing without that client. */
  const isUnplaced = (project: Project | undefined): boolean =>
    !project || (isDefaultProject(project) && !clientOfProject(project))

  /** In a workspace marked "not in daily total": the workspace the popup lists it under. */
  const isLeftOut = (taskId: string): boolean => {
    const project = projectOf(taskId)
    if (!project || isUnplaced(project)) return false
    const workspaceId = clientOfProject(project)?.workspaceId ?? project.workspaceId
    return workspaces.lookup.get(workspaceId)?.notInDailyTotal ?? false
  }

  /** Until these are read, any task might be in a workspace that is left out. */
  const marksKnown = computed(() => tasks.allLoaded && projects.allLoaded && workspaces.allLoaded)

  /** Today's time without what is marked to be left out. */
  const countedMs = computed(() =>
    marksKnown.value
      ? rows.value.reduce((sum, r) => (isLeftOut(r.taskId) ? sum : sum + r.ms), 0)
      : 0,
  )

  /** The month's finished entries, and the stores the grouping reads. */
  async function refresh(): Promise<void> {
    const range = monthRange(new Date(clockNow()))
    const [entries] = await Promise.all([
      (await getRepository()).listEntries({
        from: new Date(range.fromMs).toISOString(),
        to: new Date(range.toMs).toISOString(),
      }),
      projects.loadAll(),
      clients.loadAll(),
      workspaces.loadAll(),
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

  function clientGroup(client: Client, clientRows: TodayRow[]): TodayClientGroup {
    const byProject = new Map<string, TodayRow[]>()
    const direct: TodayRow[] = []
    for (const row of clientRows) {
      const project = projectOf(row.taskId)!
      if (isDefaultProject(project)) direct.push(row)
      else byProject.set(project.id, [...(byProject.get(project.id) ?? []), row])
    }
    const blocks = [...byProject.entries()]
      .map(([projectId, projectRows]): TodayProjectBlock => {
        const project = projects.lookup.get(projectId)!
        return {
          projectId,
          name: project.name,
          color: project.color,
          ms: sumMs(projectRows),
          rows: projectRows,
        }
      })
      .sort((a, b) => b.ms - a.ms)
    const allMs = sumMs(clientRows)
    const at = new Date(now.value)
    return {
      key: `client:${client.id}`,
      workspaceId: client.workspaceId,
      clientId: client.id,
      projectId: null,
      name: client.name,
      color: client.color,
      ms: allMs,
      rows: direct,
      projects: blocks,
      goals: client.goals.length
        ? todayGoals(
            monthMsOf(client.id),
            allMs,
            client.goals,
            workingDays.workingDaysOf(monthKeyOf(at)),
            at,
            workingDays.ownTimesOf(monthKeyOf(at)),
          )
        : [],
    }
  }

  function looseProjectGroup(project: Project, projectRows: TodayRow[]): TodayClientGroup {
    const ms = sumMs(projectRows)
    return {
      key: `project:${project.id}`,
      workspaceId: project.workspaceId,
      clientId: null,
      projectId: project.id,
      name: project.name,
      color: project.color,
      ms,
      rows: projectRows,
      projects: [],
      goals: [],
    }
  }

  function unplacedGroup(unplaced: TodayRow[]): TodayClientGroup {
    const ms = sumMs(unplaced)
    return {
      key: 'unplaced',
      workspaceId: null,
      clientId: null,
      projectId: null,
      name: null,
      color: null,
      ms,
      rows: unplaced,
      projects: [],
      goals: [],
    }
  }

  /** Clients first, then projects without a client, then what cannot be placed. */
  const rank = (g: TodayClientGroup) => (g.clientId ? 0 : g.projectId ? 1 : 2)

  const groups = computed<TodayClientGroup[]>(() => {
    const byClient = new Map<string, TodayRow[]>()
    const byLooseProject = new Map<string, TodayRow[]>()
    const unplaced: TodayRow[] = []
    for (const row of rows.value) {
      const project = projectOf(row.taskId)
      const client = clientOfProject(project)
      if (client) byClient.set(client.id, [...(byClient.get(client.id) ?? []), row])
      else if (project && !isUnplaced(project))
        byLooseProject.set(project.id, [...(byLooseProject.get(project.id) ?? []), row])
      else unplaced.push(row)
    }
    const all = [
      ...[...byClient].map(([id, r]) => clientGroup(clients.lookup.get(id)!, r)),
      ...[...byLooseProject].map(([id, r]) => looseProjectGroup(projects.lookup.get(id)!, r)),
      ...(unplaced.length ? [unplacedGroup(unplaced)] : []),
    ]
    return all.sort((a, b) => rank(a) - rank(b) || b.ms - a.ms)
  })

  /** The headings under their workspaces, in the sidebar's order; the unplaced last. */
  const sections = computed<TodayWorkspaceSection[]>(() => {
    const order = [...workspaces.lookup.keys()]
    const place = (id: string | null) => {
      const at = id === null ? -1 : order.indexOf(id)
      return at === -1 ? order.length : at
    }
    const byWorkspace = new Map<string | null, TodayClientGroup[]>()
    for (const g of groups.value) {
      byWorkspace.set(g.workspaceId, [...(byWorkspace.get(g.workspaceId) ?? []), g])
    }
    return [...byWorkspace.entries()]
      .sort(([a], [b]) => place(a) - place(b))
      .map(([id, sectionGroups]) => {
        const workspace = id === null ? undefined : workspaces.lookup.get(id)
        return {
          key: id ?? 'unplaced',
          workspaceId: workspace?.id ?? null,
          name: workspace?.name ?? null,
          marked: workspace?.notInDailyTotal ?? false,
          groups: sectionGroups,
        }
      })
  })

  return { sections, countedMs, refresh }
}
