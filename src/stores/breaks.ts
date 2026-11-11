import { defineStore } from 'pinia'
import { ref } from 'vue'
import { getRepository } from '@/storage'
import type { Break } from '@/domain/types'
import { settingKey } from '@/config/app'
import { tracksTime } from '@/domain/taskTypes'
import { useDeviceStore } from './device'
import { ownedByThisDevice, useTimerStore } from './timer'
import { useTasksStore } from './tasks'
import { usePlanStore } from './plan'
import { clockNow } from '@/utils/clock'

/**
 * When a break ends: now, but never at or before its start. A break another
 * device started can look as if it starts in the future when that device's
 * clock runs ahead, and an end that is not after the start is refused — which
 * would make starting work fail.
 */
function endFor(b: Break): string {
  const earliest = Date.parse(b.startTime) + 1
  return new Date(Math.max(clockNow(), earliest)).toISOString()
}

/** What this device stopped for a break, so ending that break brings it back. */
interface Stopped {
  breakId: string
  taskIds: string[]
}

const STOPPED_KEY = settingKey('breakStoppedTasks')

// Per device and best-effort: storage may be unavailable (private mode).
function readStopped(): Stopped | null {
  try {
    const v = JSON.parse(localStorage.getItem(STOPPED_KEY) ?? 'null') as Stopped | null
    return v && typeof v.breakId === 'string' && Array.isArray(v.taskIds) ? v : null
  } catch {
    return null
  }
}

function writeStopped(v: Stopped | null): void {
  try {
    if (v) localStorage.setItem(STOPPED_KEY, JSON.stringify(v))
    else localStorage.removeItem(STOPPED_KEY)
  } catch {
    /* best-effort */
  }
}

/**
 * Tracked breaks. Two rules keep work and break from overlapping while
 * timers run: a break stops this device's work timers, and starting work ends
 * a running break (`endIfRunning`, called by the timer store). Breaks live in
 * their own table, so no sum of work time can include them.
 *
 * Every action reads storage, not `running`: another device may have started
 * or ended a break that this store has not reloaded yet.
 */
export const useBreaksStore = defineStore('breaks', () => {
  const running = ref<Break | null>(null)
  /** When the latest break ended — what a break reminder counts from. */
  const lastBreakEnd = ref<string | null>(null)
  const error = ref<string | null>(null)
  /** True once `running` has been read: before that, null may only mean "not read yet". */
  const loaded = ref(false)
  let starting: Promise<Break> | null = null

  async function load(): Promise<void> {
    try {
      const repo = await getRepository()
      const [open, latest] = await Promise.all([repo.runningBreak(), repo.latestFinishedBreak()])
      running.value = open
      lastBreakEnd.value = latest?.endTime ?? null
      loaded.value = true
      error.value = null
    } catch (e) {
      error.value = (e as Error).message
    }
  }

  async function doStart(note: string): Promise<Break> {
    error.value = null
    try {
      const timer = useTimerStore()
      const device = useDeviceStore()
      await device.load()
      // what this device is doing right now is what ending the break brings back
      const taskIds = timer.runningEntries.filter(ownedByThisDevice).map((e) => e.taskId)
      await timer.stopAll()
      const repo = await getRepository()
      let open = await repo.runningBreak() // another device may have started one
      if (!open) {
        try {
          open = await repo.startBreak(await device.requireId(), note)
        } catch (e) {
          open = await repo.runningBreak() // started meanwhile, by sync
          if (!open) throw e
        }
      }
      if (taskIds.length) writeStopped({ breakId: open.id, taskIds })
      running.value = open
      return open
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  /**
   * Start a break: this device's work timers stop. A break already running
   * here or elsewhere is joined, not doubled; a second call while the first
   * is still on its way gets the same break.
   */
  function start(note = ''): Promise<Break> {
    starting ??= doStart(note).finally(() => (starting = null))
    return starting
  }

  /** Save a finished break, e.g. idle time counted as a break. Work is not touched. */
  async function record(startIso: string, endIso: string, note = ''): Promise<Break> {
    error.value = null
    try {
      const deviceId = await useDeviceStore().requireId()
      const repo = await getRepository()
      const b = await repo.addBreak(deviceId, startIso, endIso, note)
      await load()
      return b
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  /** End every running break (sync can bring more than one); their ids. */
  async function closeAll(): Promise<string[]> {
    const repo = await getRepository()
    const closed: string[] = []
    for (let open = await repo.runningBreak(); open; open = await repo.runningBreak()) {
      if (closed.includes(open.id)) break // did not close: never loop
      await repo.endBreak(open.id, endFor(open))
      closed.push(open.id)
    }
    if (closed.includes(readStopped()?.breakId ?? '')) writeStopped(null)
    await load()
    return closed
  }

  /**
   * End the running break. `resume` restarts what this device stopped for
   * it, minus tasks done meanwhile or already running anywhere — the rule
   * Play follows, so nothing is tracked twice.
   */
  async function end({ resume = false }: { resume?: boolean } = {}): Promise<void> {
    error.value = null
    try {
      const stopped = readStopped()
      const closed = await closeAll()
      if (!resume || !stopped || !closed.includes(stopped.breakId)) return
      const timer = useTimerStore()
      const tasks = useTasksStore()
      const plan = usePlanStore()
      // a task the plan made read-only meanwhile stays stopped; the rest resume
      const startable = stopped.taskIds.filter((id) => {
        const task = tasks.lookup.get(id)
        return (
          !!task &&
          !task.done &&
          tracksTime(task.taskType) &&
          !timer.isTaskRunning(id) &&
          plan.taskEditable(task)
        )
      })
      // One of the group back on already (on any device: the timers are one
      // shared set): join it rather than switch, which would stop it again.
      if (timer.runningEntries.length === 0) await timer.resumeTasks(startable)
      else for (const id of startable) await timer.startAlongside(id, '')
    } catch (e) {
      error.value = (e as Error).message
      throw e
    }
  }

  /**
   * Work is starting: end any running break. Never throws — a break that
   * cannot be closed must not stop work from starting; `error` says why.
   */
  async function endIfRunning(): Promise<void> {
    try {
      await closeAll()
    } catch (e) {
      error.value = (e as Error).message
    }
  }

  return { running, lastBreakEnd, loaded, error, load, start, end, endIfRunning, record }
})
