<script setup lang="ts">
import { computed, watch } from 'vue'
import { Check } from '@lucide/vue'
import { defaultWorkingDays, monthDays, monthPlan } from '@/utils/workGoal'
import { useFormat } from '@/composables/useFormat'
import { useSettingsStore } from '@/stores/settings'
import { useViewStore } from '@/stores/view'
import GoalSwitch from '@/components/GoalSwitch.vue'
import MonthGoalGrid from './MonthGoalGrid.vue'
import type { ClientGoal } from '@/domain/types'

// The expanded card's month: one heading that says which month and which
// goal, the five numbers that answer "where am I", then the calendar they
// came from.
const props = defineProps<{
  goal: ClientGoal
  goalName: string
  monthMs: number
  daily?: Map<string, number>
  choices: { id: string; name: string }[]
}>()
const emit = defineEmits<{ pick: [id: string] }>()

const settings = useSettingsStore()
const viewState = useViewStore()
const fmt = useFormat()

// The card is rebuilt at most once a minute anyway; "now" is read once per
// recompute so every derived value agrees on which day it is.
const now = () => new Date()

// "YYYY-MM" — the key the working-day selection is scoped to
const monthKey = computed(() => {
  const d = now()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
})

// A watch rather than a computed: seeding writes to the very store field the
// plan reads, and a computed that mutates its own dependency invalidates
// itself. `immediate` makes the selection exist before the first render.
watch(
  monthKey,
  (key) => viewState.ensureWorkingDays(key, () => defaultWorkingDays(monthDays(now()))),
  { immediate: true },
)

const plan = computed(() =>
  monthPlan(props.monthMs, props.goal, viewState.workingDays, props.daily, now()),
)

const monthTitle = computed(() =>
  new Intl.DateTimeFormat(settings.locale, { month: 'long', year: 'numeric' }).format(now()),
)
</script>

<template>
  <div class="pace" data-test="goal-pace">
    <div class="sec-head">
      <span class="goal-title">
        {{ $t('goal.monthLabel') }}
        <span class="sec-month" data-test="goal-month-name">{{ monthTitle }}</span>
      </span>
      <GoalSwitch
        v-if="choices.length > 1"
        :choices="choices"
        :active-id="goal.id"
        @select="emit('pick', $event)"
      />
      <!-- one goal: nothing to switch between, but the plan still belongs
           to it by name -->
      <span v-else class="sec-goal">{{ goalName }}</span>
    </div>

    <div class="strip stats" data-test="goal-month-stats">
      <span class="strip-item">
        <span class="strip-value" data-test="goal-stat-tracked">{{ fmt.duration(monthMs) }}</span>
        <span class="strip-label">{{ $t('goal.statTracked') }}</span>
      </span>
      <span class="strip-item">
        <span class="strip-value" data-test="goal-stat-target">{{
          fmt.duration(plan.monthlyMs)
        }}</span>
        <span class="strip-label">{{ $t('goal.statTarget') }}</span>
      </span>
      <span class="strip-item">
        <template v-if="plan.reached">
          <Check class="strip-check" :size="13" :stroke-width="3" />
          <span class="strip-label" data-test="goal-stat-remaining">{{
            $t('goal.statReached')
          }}</span>
        </template>
        <template v-else>
          <span class="strip-value" data-test="goal-stat-remaining">{{
            fmt.duration(plan.remainingMs)
          }}</span>
          <span class="strip-label">{{ $t('goal.statRemaining') }}</span>
        </template>
      </span>
      <span class="strip-item">
        <span class="strip-value" data-test="goal-pace-days">{{ plan.daysLeft }}</span>
        <span class="strip-label">{{ $t('goal.statDaysLeft') }}</span>
      </span>
      <span class="strip-item">
        <span class="strip-value" data-test="goal-stat-perday">{{
          fmt.duration(plan.perDayMs)
        }}</span>
        <span class="strip-label">{{ $t('goal.statPerDay') }}</span>
      </span>
    </div>

    <MonthGoalGrid :days="plan.days" />
    <p class="grid-hint">{{ $t('goal.dayToggleHint') }}</p>
  </div>
</template>

<style scoped src="./goalStrip.css"></style>
<style scoped>
/* month block: heading, numbers, calendar, footnote — evenly spaced */
.pace {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
/* month section head: which month, and which goal its numbers follow */
.sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}
.sec-month {
  margin-left: var(--space-1);
  text-transform: none;
  letter-spacing: normal;
  font-weight: 600;
  color: var(--text);
}
/* the single-goal stand-in for the switch: names the goal, offers no choice */
.sec-goal {
  font-size: 0.68rem;
  font-weight: 600;
  color: var(--text-muted);
}
/* how the grid is operated — a footnote to it, not a heading over it */
.grid-hint {
  margin: 0;
  font-size: 0.68rem;
  color: var(--text-muted);
}
</style>
