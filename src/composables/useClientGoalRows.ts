import { computed, ref, watch, type Ref } from 'vue'
import type { ClientGoal, NewClientGoal } from '@/domain/types'
import { weeklyTargetMinutes } from '@/utils/workGoal'
import { useFormat } from '@/composables/useFormat'

/** One editable row. Hours, because that is the unit the user thinks in. */
export interface GoalRow {
  key: number
  /** Absent until the row is saved — a row the user just added has no id yet. */
  id?: string
  label: string
  hours: number | null
}

export const MAX_GOALS = 6

const toMinutes = (hours: number | null): number | null =>
  hours != null && Number.isFinite(hours) && hours > 0 ? Math.round(hours * 60) : null

/** The client form's work-time goals: the editable rows and what they save as. */
export function useClientGoalRows(initialGoals: Ref<ClientGoal[] | undefined>) {
  const fmt = useFormat()
  let nextGoalKey = 0
  const goalRows = ref<GoalRow[]>(
    (initialGoals.value ?? []).map((g) => ({
      key: nextGoalKey++,
      id: g.id,
      label: g.label,
      hours: g.minutes / 60,
    })),
  )

  function addGoal() {
    if (goalRows.value.length >= MAX_GOALS) return
    goalRows.value = [...goalRows.value, { key: nextGoalKey++, label: '', hours: null }]
  }
  function removeGoal(key: number) {
    goalRows.value = goalRows.value.filter((r) => r.key !== key)
  }

  /** Rows without a usable number are not goals; an empty row is how you cancel one. */
  const normGoals = computed<NewClientGoal[]>(() =>
    goalRows.value
      .map((r) => ({
        ...(r.id ? { id: r.id } : {}),
        label: r.label.trim(),
        minutes: toMinutes(r.hours),
      }))
      .filter((g): g is NewClientGoal => g.minutes != null),
  )

  /**
   * A row the user just added carries no id until the save comes back with one.
   * `goalRows` is built once, while `initial` is replaced whenever the store
   * reloads, and the edit page deliberately stays put after a save. Without this,
   * the next save in the same session would send that goal back with no id; the
   * repository would read it as brand new, tombstone the row it created a moment
   * ago and insert a fresh one, so every save would churn the goal's identity.
   *
   * Ids are adopted onto id-less rows rather than the rows being rebuilt from
   * `initial`: a store reload can come from anywhere in the app, and rebuilding
   * then would throw away an edit in progress. `minutes` is the key because it is
   * unique within one client's list; `goalsValid` below refuses a save in which
   * two goals share a threshold.
   */
  watch(initialGoals, (goals) => {
    if (!goals?.length) return
    const claimed = new Set(goalRows.value.map((r) => r.id).filter(Boolean))
    goalRows.value = goalRows.value.map((row) => {
      if (row.id) return row
      const minutes = toMinutes(row.hours)
      const match = goals.find((g) => g.minutes === minutes && !claimed.has(g.id))
      if (!match) return row
      claimed.add(match.id)
      return { ...row, id: match.id }
    })
  })

  // Two goals at one threshold draw two markers on the same pixel and two
  // identical lines — valid-looking input, visibly broken output.
  const goalsValid = computed(() => {
    const mins = normGoals.value.map((g) => g.minutes)
    return new Set(mins).size === mins.length
  })

  const weeklyPreview = computed(() =>
    normGoals.value.map((g) => fmt.duration(weeklyTargetMinutes(g.minutes) * 60_000)).join(' · '),
  )

  return { goalRows, addGoal, removeGoal, normGoals, goalsValid, weeklyPreview }
}
