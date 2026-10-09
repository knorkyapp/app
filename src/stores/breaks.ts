import { defineStore } from 'pinia'
import { ref } from 'vue'
import { getRepository } from '@/storage'
import type { Break } from '@/domain/types'
import { useDeviceStore } from './device'
import { useTimerStore } from './timer'

/**
 * When a break ends: now, but never at or before its start. A break another
 * device started can look as if it starts in the future when that device's
 * clock runs ahead, and an end that is not after the start is refused — which
 * would make starting work fail.
 */
function endFor(b: Break): string {
  const earliest = Date.parse(b.startTime) + 1
  return new Date(Math.max(Date.now(), earliest)).toISOString()
}

/**
 * Tracked breaks. Two rules keep work and break from overlapping while
 * timers run: a break stops this device's work timers (keeping them as the
 * resume set), and starting work ends a running break (`endIfRunning`, called
 * by the timer store). Breaks live in their own table, so no sum of work time
 * can include them.
 */
export const useBreaksStore = defineStore('breaks', () => {
  const running = ref<Break | null>(null)
  /** When the latest break ended — what a break reminder counts from. */
  const lastBreakEnd = ref<string | null>(null)
  const error = ref<string | null>(null)

  async function load(): Promise<void> {
    try {
      const repo = await getRepository()
      const [open, latest] = await Promise.all([repo.runningBreak(), repo.latestFinishedBreak()])
      running.value = open
      lastBreakEnd.value = latest?.endTime ?? null
    } catch (e) {
      error.value = (e as Error).message
    }
  }

  /** Start a break; a break already running (here or on another device) is returned as is. */
  async function start(note = ''): Promise<Break> {
    error.value = null
    await load() // another device may have started one
    if (running.value) return running.value
    await useTimerStore().stopAll()
    const device = useDeviceStore()
    await device.load()
    const repo = await getRepository()
    running.value = await repo.startBreak(device.id ?? '', note)
    return running.value
  }

  async function close(b: Break): Promise<void> {
    const repo = await getRepository()
    const ended = await repo.endBreak(b.id, endFor(b))
    running.value = null
    lastBreakEnd.value = ended.endTime
  }

  /**
   * End the running break. `resume` restarts the tasks this device was
   * tracking when the break began — only on the device that started it; the
   * resume set of any other device is not this break's business.
   */
  async function end({ resume = false }: { resume?: boolean } = {}): Promise<void> {
    error.value = null
    const b = running.value
    if (!b) return
    await close(b)
    if (!resume) return
    const device = useDeviceStore()
    await device.load()
    if (device.id === null || b.ownerDeviceId !== device.id) return
    const timer = useTimerStore()
    await timer.resumeTasks(timer.lastRunningTaskIds)
  }

  /** Work is starting: end any running break, asking storage rather than
   *  `running`, which may not have caught another device's break yet. */
  async function endIfRunning(): Promise<void> {
    const repo = await getRepository()
    const open = await repo.runningBreak()
    if (open) await close(open)
  }

  return { running, lastBreakEnd, error, load, start, end, endIfRunning }
})
