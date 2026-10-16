import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSettingsStore } from '@/stores/settings'
import type { ClientGoal } from '@/domain/types'

/**
 * The work-goal card's goals as the user picks between them: their names, the
 * choices for the switch, and the goal the bar and the month plan follow.
 */
export function useWorkGoalChoice(goals: () => ClientGoal[], monthMs: () => number) {
  const { t } = useI18n()
  const settings = useSettingsStore()

  /** An unlabelled goal is named by its rank, which is all a bare threshold needs. */
  const nameOf = (m: { label: string }, i: number) =>
    m.label || t('goal.defaultLabel', { n: i + 1 })

  const sortedGoals = computed(() => [...goals()].sort((a, b) => a.minutes - b.minutes))

  /** Goals as pickable chips; the name fallback matches the rest of the card. */
  const choices = computed(() =>
    sortedGoals.value.map((g, i) => ({ id: g.id, name: nameOf(g, i) })),
  )

  /**
   * The goal the month plan is built around: the user's pick when it still
   * exists (it will not after switching client), else the next unreached one,
   * else the largest — once everything is met there is nothing left to chase.
   */
  const activeGoal = computed<ClientGoal | null>(() => {
    const list = sortedGoals.value
    if (list.length === 0) return null
    const picked = list.find((g) => g.id === settings.workGoalId)
    if (picked) return picked
    const monthlyMs = (g: ClientGoal) => g.minutes * 60_000
    return list.find((g) => monthMs() < monthlyMs(g)) ?? list[list.length - 1]
  })

  const activeGoalName = computed(() => {
    const g = activeGoal.value
    return g ? nameOf(g, sortedGoals.value.indexOf(g)) : ''
  })

  function pick(id: string): void {
    settings.workGoalId = id
  }

  return { nameOf, sortedGoals, choices, activeGoal, activeGoalName, pick }
}
