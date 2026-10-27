import { defineStore } from 'pinia'
import { ref } from 'vue'
import { getRepository } from '@/storage'
import { defaultWorkingDays, monthDays } from '@/utils/workGoal'

/** What the user changed about a day: is it a working day, and its own time. */
interface DayChange {
  working: boolean
  /** null: the plan spreads the month's goal over the day */
  minutes: number | null
}

const MS_PER_MIN = 60_000

/**
 * The days the user counts as working days in the month plan, and the own
 * time they set for some of them. A day is one if it falls Monday to Friday,
 * unless the user tapped it; those days are stored and sync, one calendar
 * for all clients.
 */
export const useWorkingDaysStore = defineStore('workingDays', () => {
  // the changed days: local date key ("YYYY-MM-DD") → what changed
  const changed = ref<ReadonlyMap<string, DayChange>>(new Map())

  async function load(): Promise<void> {
    const repo = await getRepository()
    const days = await repo.listWorkingDays()
    changed.value = new Map(days.map((d) => [d.day, { working: d.working, minutes: d.minutes }]))
  }

  /** A month's working days ("YYYY-MM"): Monday to Friday, as the user changed them. */
  function workingDaysOf(month: string): ReadonlySet<string> {
    const [year, m] = month.split('-').map(Number)
    const days = defaultWorkingDays(monthDays(new Date(), new Date(year, m - 1, 1)))
    for (const [day, change] of changed.value) {
      if (!day.startsWith(`${month}-`)) continue
      if (change.working) days.add(day)
      else days.delete(day)
    }
    return days
  }

  /** A month's own times ("YYYY-MM"), in ms by day; the month plan's input. */
  function ownTimesOf(month: string): ReadonlyMap<string, number> {
    const own = new Map<string, number>()
    for (const [day, change] of changed.value) {
      if (day.startsWith(`${month}-`) && change.working && change.minutes !== null) {
        own.set(day, change.minutes * MS_PER_MIN)
      }
    }
    return own
  }

  /** The own time of one day, in minutes; null when it has none. */
  function ownMinutesOn(dateKey: string): number | null {
    const change = changed.value.get(dateKey)
    return change?.working ? change.minutes : null
  }

  /**
   * Saves a day as `change`, on screen at once. Rejects when it could not be
   * saved, with the day shown as it was again.
   */
  async function save(dateKey: string, change: DayChange): Promise<void> {
    const before = changed.value
    // replaced rather than mutated so the computed views that read it re-run
    changed.value = new Map(before).set(dateKey, change)
    try {
      await (await getRepository()).setWorkingDay(dateKey, change.working, change.minutes)
    } catch (e) {
      // unless another change to the day came in meanwhile
      const now = changed.value.get(dateKey)
      if (now?.working === change.working && now.minutes === change.minutes) {
        changed.value = before
      }
      throw e
    }
  }

  /** Switches a day in or out; either way it loses its own time. */
  async function toggle(dateKey: string): Promise<void> {
    const working = !workingDaysOf(dateKey.slice(0, 7)).has(dateKey)
    await save(dateKey, { working, minutes: null })
  }

  /** Gives a day its own time, which makes it a working day; null takes the
   *  own time away and leaves a working day. */
  async function setOwnTime(dateKey: string, minutes: number | null): Promise<void> {
    await save(dateKey, { working: true, minutes })
  }

  return { load, workingDaysOf, ownTimesOf, ownMinutesOn, toggle, setOwnTime }
})
