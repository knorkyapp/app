<script setup lang="ts">
import { Check } from '@lucide/vue'
import { useFormat } from '@/composables/useFormat'
import type { MonthPlan } from '@/utils/workGoal'

// The month's numbers. This month answers "where am I, and what is left per
// day"; a month gone by has no day left to plan, so it says how it ended and
// over how many working days.
defineProps<{ plan: MonthPlan; monthMs: number; past: boolean }>()

const fmt = useFormat()
// round figures: "80h" reads faster than "80h 0m"
const hours = (ms: number) => fmt.duration(ms, { dropZeroMinutes: true })
</script>

<template>
  <div class="strip stats" data-test="goal-month-stats">
    <span class="strip-item">
      <span class="strip-value" data-test="goal-stat-tracked">{{ hours(monthMs) }}</span>
      <span class="strip-label">{{ $t('goal.statTracked') }}</span>
    </span>
    <span class="strip-item">
      <span class="strip-value" data-test="goal-stat-target">{{ hours(plan.monthlyMs) }}</span>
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
          hours(plan.remainingMs)
        }}</span>
        <span class="strip-label">{{ $t(past ? 'goal.statShort' : 'goal.statRemaining') }}</span>
      </template>
    </span>
    <span v-if="past" class="strip-item">
      <span class="strip-value" data-test="goal-stat-workdays">{{ plan.workingDaysTotal }}</span>
      <span class="strip-label">{{ $t('goal.statWorkingDays') }}</span>
    </span>
    <template v-else>
      <span class="strip-item">
        <span class="strip-value" data-test="goal-pace-days">{{ plan.daysLeft }}</span>
        <span class="strip-label">{{ $t('goal.statDaysLeft') }}</span>
      </span>
      <span class="strip-item">
        <span class="strip-value" data-test="goal-stat-perday">{{ hours(plan.perDayMs) }}</span>
        <span class="strip-label">{{ $t('goal.statPerDay') }}</span>
      </span>
    </template>
  </div>
</template>

<style scoped src="./goalStrip.css"></style>
