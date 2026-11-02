import { computed, onMounted, ref, watch } from 'vue'
import { getRepository } from '@/storage'
import type { AgentWork } from '@/domain/types'
import { useProjectsStore } from '@/stores/projects'
import { useTasksStore } from '@/stores/tasks'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'
import { byAgent, sumAgentWork } from '@/utils/agentWork'
import { localDateKey } from '@/utils/contributions'
import { monthRange, weekRange } from '@/utils/workGoal'
import { projectInScope, type ReportScope } from '@/utils/reportScope'
import { clockNow } from '@/utils/clock'
import { createLogger } from '@/utils/log'

const log = createLogger('agent-work')

/** First and last day (inclusive) of a range whose end is exclusive. */
function dayBounds(range: { fromMs: number; toMs: number }): { from: string; to: string } {
  const lastDay = new Date(range.toMs)
  lastDay.setDate(lastDay.getDate() - 1)
  return { from: localDateKey(new Date(range.fromMs)), to: localDateKey(lastDay) }
}

/**
 * What coding agents did today, this week and this month in a report scope:
 * time and tokens of the agents, never the person's working time. Week and
 * month are the ones the person's own figures use. A row counts through its
 * task's project, or its own project; a row with neither only with no scope.
 */
export function useAgentWork(scope: () => ReportScope) {
  const projects = useProjectsStore()
  const tasks = useTasksStore()
  const settings = useSettingsStore()
  const sync = useSyncStore()
  const rows = ref<AgentWork[]>([])
  // true once the first read is in, failed or not
  const loaded = ref(false)

  const days = computed(() => {
    const now = new Date(clockNow())
    const week = dayBounds(weekRange(now, settings.weekStart))
    const month = dayBounds(monthRange(now))
    return { today: localDateKey(now), week, month }
  })

  // Only the newest load may write: a slow answer must not undo a newer one.
  let request = 0
  async function reload(): Promise<void> {
    const mine = ++request
    const { week, month } = days.value
    const from = week.from < month.from ? week.from : month.from
    const to = week.to > month.to ? week.to : month.to
    try {
      const found = await (await getRepository()).listAgentWork(from, to)
      if (mine === request) rows.value = found
    } catch (e) {
      log.error('could not read agent work', e)
    } finally {
      if (mine === request) loaded.value = true
    }
  }

  const projectOf = (row: AgentWork) => {
    const task = row.taskId ? tasks.lookup.get(row.taskId) : undefined
    const projectId = task?.projectId ?? row.projectId
    return projectId ? projects.lookup.get(projectId) : undefined
  }

  const inScope = computed(() => rows.value.filter((r) => projectInScope(scope(), projectOf(r))))
  const between = (from: string, to: string) =>
    inScope.value.filter((r) => r.day >= from && r.day <= to)

  const monthRows = computed(() => between(days.value.month.from, days.value.month.to))
  const today = computed(() => sumAgentWork(between(days.value.today, days.value.today)))
  const week = computed(() => sumAgentWork(between(days.value.week.from, days.value.week.to)))
  const month = computed(() => sumAgentWork(monthRows.value))
  const agents = computed(() => byAgent(monthRows.value))
  const hasAny = computed(() => inScope.value.length > 0)

  onMounted(reload)
  // read straight from the repository, which no store reloads after a sync
  watch(() => sync.revision, reload)
  watch(() => settings.weekStart, reload)

  return { today, week, month, agents, hasAny, loaded, reload }
}
