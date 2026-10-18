import { defineStore } from 'pinia'
import { ref } from 'vue'
import { getRepository } from '@/storage'
import { defaultWorkingDays, monthDays } from '@/utils/workGoal'

/**
 * The days the user counts as working days in the month plan. A day is one if
 * it falls Monday to Friday, unless the user tapped it; those days are stored
 * and sync, one calendar for all clients.
 */
export const useWorkingDaysStore = defineStore('workingDays', () => {
  // the changed days: local date key ("YYYY-MM-DD") → is it a working day
  const changed = ref<ReadonlyMap<string, boolean>>(new Map())

  async function load(): Promise<void> {
    const repo = await getRepository()
    const days = await repo.listWorkingDays()
    changed.value = new Map(days.map((d) => [d.day, d.working]))
  }

  /** A month's working days ("YYYY-MM"): Monday to Friday, as the user changed them. */
  function workingDaysOf(month: string): ReadonlySet<string> {
    const [year, m] = month.split('-').map(Number)
    const days = defaultWorkingDays(monthDays(new Date(), new Date(year, m - 1, 1)))
    for (const [day, working] of changed.value) {
      if (!day.startsWith(`${month}-`)) continue
      if (working) days.add(day)
      else days.delete(day)
    }
    return days
  }

  /**
   * Switches a day in or out, on screen at once. Rejects when it could not be
   * saved, with the day shown as it was again.
   */
  async function toggle(dateKey: string): Promise<void> {
    const before = changed.value
    const working = !workingDaysOf(dateKey.slice(0, 7)).has(dateKey)
    // replaced rather than mutated so the computed views that read it re-run
    changed.value = new Map(before).set(dateKey, working)
    try {
      await (await getRepository()).setWorkingDay(dateKey, working)
    } catch (e) {
      if (changed.value.get(dateKey) === working) changed.value = before
      throw e
    }
  }

  return { load, workingDaysOf, toggle }
})
