import { computed, onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { getRepository } from '@/storage'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { useTimerStore } from '@/stores/timer'
import { useSyncStore } from '@/stores/sync'
import { useToastsStore } from '@/stores/toasts'
import { useDeviceStore } from '@/stores/device'
import { usePlanStore } from '@/stores/plan'
import { useToday } from '@/composables/useToday'
import { refreshAfterTimeEdit } from '@/composables/refreshAfterTimeEdit'
import { clockNow } from '@/utils/clock'
import { planTrackedTimeEdit } from '@/utils/trackedTimeEdit'
import { applyTrackedTimeEdits } from '@/utils/applyTrackedTimeEdits'
import {
  dayRange,
  dayTotalMs,
  reviewDay,
  shiftDay,
  summarizeDay,
  type DayTaskRow,
} from '@/utils/dayReview'
import type { TimeEntry } from '@/domain/types'

/** How often a running timer's time moves on in the list. */
const TICK_MS = 15_000

/**
 * The day review: the tasks worked on one day, with their time. The day lives
 * in the URL (`?day=`, absent for yesterday), so the side panel and the full
 * page show the same day and hand it to each other.
 */
export function useDayReview() {
  const { t } = useI18n()
  const route = useRoute()
  const router = useRouter()
  const tasks = useTasksStore()
  const projects = useProjectsStore()
  const timer = useTimerStore()
  const sync = useSyncStore()
  const toasts = useToastsStore()
  const plan = usePlanStore()
  const today = useToday()

  const day = computed(() => reviewDay(route.query.day, today.value))
  const isToday = computed(() => day.value === today.value)
  const yesterday = computed(() => shiftDay(today.value, -1))

  // each day is a history step, so Back returns to the day before
  function setDay(next: string): void {
    if (next > today.value) return
    void router.push({
      path: route.path,
      query: { ...route.query, day: next === yesterday.value ? undefined : next },
    })
  }
  const previous = () => setDay(shiftDay(day.value, -1))
  const next = () => setDay(shiftDay(day.value, 1))

  // ---- loading ----
  const entries = ref<TimeEntry[]>([])
  const loading = ref(true)
  // a newer day can be asked for before the last one arrives: its answer wins
  let requestSeq = 0
  async function reload(): Promise<void> {
    const seq = ++requestSeq
    loading.value = true
    try {
      const repo = await getRepository()
      const fetched = await repo.listEntries(dayRange(day.value))
      if (seq !== requestSeq) return
      entries.value = fetched
    } finally {
      if (seq === requestSeq) loading.value = false
    }
  }
  void Promise.all([tasks.loadAll(), projects.loadAll()])
  watch(day, reload, { immediate: true })
  // another device's change, or a timer started or stopped here
  watch(() => sync.revision, reload)
  watch(() => timer.runningEntries.map((e) => e.id).join(), reload)

  // ---- a running timer's time moves on ----
  const now = ref(clockNow())
  const ticker = setInterval(() => {
    if (entries.value.some((e) => e.endTime === null)) now.value = clockNow()
  }, TICK_MS)
  onScopeDispose(() => clearInterval(ticker))

  const credited = (e: TimeEntry): number =>
    e.endTime === null ? timer.liveCreditedFor(e.id, now.value) || e.durationMs : e.durationMs

  const rows = computed(() => summarizeDay(entries.value, credited))
  const totalMs = computed(() => dayTotalMs(rows.value))

  // ---- the task behind a row ----
  const taskOf = (row: DayTaskRow) => tasks.lookup.get(row.taskId) ?? null
  const projectOf = (row: DayTaskRow) => {
    const task = taskOf(row)
    return task ? (projects.lookup.get(task.projectId) ?? null) : null
  }

  /** Give a task `targetMs` on the day under review, as a task's history does. */
  async function retime(row: DayTaskRow, targetMs: number): Promise<void> {
    const edits = planTrackedTimeEdit(row.entries, targetMs)
    if (edits.length === 0) return
    if (!plan.allows(() => plan.guardTask(row.taskId))) return
    try {
      const deviceId = await useDeviceStore().requireId()
      await applyTrackedTimeEdits(await getRepository(), edits, row.entries, deviceId)
    } catch (e) {
      toasts.show({ message: t('taskInfo.timeEditFailed', { message: (e as Error).message }) })
    }
    // the task's totals on every other screen change with it
    await Promise.all([reload(), refreshAfterTimeEdit()])
  }

  return {
    day,
    today,
    yesterday,
    isToday,
    previous,
    next,
    setDay,
    loading,
    rows,
    totalMs,
    taskOf,
    projectOf,
    retime,
  }
}
