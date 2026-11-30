<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check } from '@lucide/vue'
import { weekGoalFrom, weekRange, lastDayOf } from '@/utils/workGoal'
import {
  catchUpWeekTargets,
  monthPartOfWeek,
  plainWeekTargets,
  trackedOnDays,
  weekWorkingDays,
  type WeekTarget,
} from '@/utils/weekCatchUp'
import { useFormat } from '@/composables/useFormat'
import { useMonthWorkingDays } from '@/composables/useMonthWorkingDays'
import { useSettingsStore } from '@/stores/settings'
import WeekGoalBar from './WeekGoalBar.vue'
import type { ClientGoal } from '@/domain/types'

// The work-goal card's week: its header, the bar, and on the expanded card the
// time still owed to each goal. The bar measures the week one of two ways —
// what it needs to bring the month back on pace by its end, or one plain week
// of the month — and a tap on it switches (settings.workGoalBar).
const props = defineProps<{
  goals: ClientGoal[]
  sortedGoals: ClientGoal[]
  weekMs: number
  monthMs: number
  daily?: Map<string, number>
  compact?: boolean
  activeGoal: ClientGoal | null
  nameOf: (m: { label: string }, i: number) => string
}>()

const { t } = useI18n()
const settings = useSettingsStore()
const fmt = useFormat()

const workingDays = useMonthWorkingDays()
const catchUp = computed(() => settings.workGoalBar === 'catchUp')
function switchView(): void {
  settings.workGoalBar = catchUp.value ? 'week' : 'catchUp'
}

const fullWeek = computed(() => weekRange(new Date(), fmt.weekStart.value))
// The week as the month's goals see it: a week over the month's edge is only
// its days in this month, and so is its time. The rest is the next month's.
const week = computed(() => monthPartOfWeek(fullWeek.value, new Date()))
const weekMs = computed(() => {
  const cut = week.value.fromMs !== fullWeek.value.fromMs || week.value.toMs !== fullWeek.value.toMs
  return cut && props.daily ? trackedOnDays(props.daily, week.value) : props.weekMs
})

/** Each goal as this week's target, in the view the bar is in. */
const targets = computed<WeekTarget[]>(() => {
  const now = new Date()
  const { monthMs, goals } = props
  if (catchUp.value) {
    return catchUpWeekTargets(weekMs.value, monthMs, goals, workingDays.value, now, week.value)
  }
  // a cut week asks only its share of a whole one, by its working days
  const part = weekWorkingDays(week.value, workingDays.value, now)
  const whole = weekWorkingDays(fullWeek.value, workingDays.value, now).total
  return plainWeekTargets(goals, part, whole > 0 ? part.total / whole : 1)
})
// the whole ladder, scaled to the largest goal
const ladder = computed(() => weekGoalFrom(weekMs.value, targets.value))

// the span of the week, from the configured first day, e.g. "6.–12. Juli" / "Jul 6 – 12";
// a week cut at the month's edge shows only its days in this month
const weekRangeLabel = computed(() => {
  const range = week.value
  const from = new Date(range.fromMs)
  // toMs is the exclusive end (the next week's first day); step back one
  // calendar day for the label
  const to = lastDayOf(range)
  const opts: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' }
  const f = new Intl.DateTimeFormat(settings.locale, opts)
  // formatRange collapses a shared month ("6.–12. Juli"); fall back if unsupported
  return typeof f.formatRange === 'function'
    ? f.formatRange(from, to)
    : `${f.format(from)} – ${f.format(to)}`
})

const goalLines = computed(() =>
  ladder.value.markers.map((m, i) => ({
    id: m.id,
    name: props.nameOf(m, i),
    reached: m.reached,
    time: fmt.duration(m.remainingMs),
    // A goal the month already meets asks the catch-up week for nothing more,
    // so its "target" is only what you tracked: no number in brackets then.
    weeklyMs: catchUp.value && m.reached ? null : m.weeklyMs,
  })),
)

/**
 * The bar's own view of the week. The expanded card draws the whole ladder, so
 * it scales to the largest goal; the collapsed card has only the bar to say it
 * with, so it scales to the goal the switch has picked and keeps just the rungs
 * below it. Without a pick — or without goals — the two are the same thing.
 */
const weekBar = computed(() => {
  const g = props.activeGoal
  if (!props.compact || !g) return ladder.value
  const upToActive = new Set(
    props.sortedGoals.filter((x) => x.minutes <= g.minutes).map((x) => x.id),
  )
  return weekGoalFrom(
    weekMs.value,
    targets.value.filter((t) => upToActive.has(t.id)),
  )
})

/**
 * Where the week should be by tonight, for the goal the switch has picked.
 * None once that is the end of the bar (late in the week, or at the weekend):
 * the end already says it.
 */
const byNow = computed(() => {
  const list = targets.value
  const target = list.find((x) => x.id === props.activeGoal?.id) ?? list[list.length - 1]
  const scale = weekBar.value.scaleMaxMs
  if (!target || target.byNowMs === null || scale <= 0) return null
  const frac = Math.min(1, target.byNowMs / scale)
  if (frac >= 1) return null
  return {
    frac,
    title: t('goal.byNow', { time: fmt.duration(target.byNowMs) }),
  }
})

const switchLabel = computed(() => t(catchUp.value ? 'goal.showPlainWeek' : 'goal.showCatchUp'))

/**
 * What the collapsed card still owes you, as one number riding the bar: the
 * time left to the next goal not yet met, or a tick once they all are. The
 * rungs below and above it are the marks on the bar, so they need no sentence.
 */
const barBadge = computed(() => {
  const { markers, fillFrac } = weekBar.value
  if (!props.compact || !markers.length) return null
  const next = markers.find((m) => !m.reached)
  return {
    text: next ? `+${fmt.duration(next.remainingMs)}` : '',
    frac: fillFrac,
    // past two thirds there is no empty track left to write on, so the label
    // moves inside the fill and hangs off its edge instead
    inside: fillFrac > 0.66,
  }
})

/** The whole ladder, on hover — the bar itself only shows the next rung. */
const ladderTitle = computed(() =>
  goalLines.value
    .map((l) =>
      l.reached
        ? t('goal.targetReached', { label: l.name })
        : t('goal.toTarget', { remaining: l.time, label: l.name }),
    )
    .join(' · '),
)
const barTitle = computed(() =>
  props.compact
    ? `${ladderTitle.value}
${switchLabel.value}`
    : switchLabel.value,
)
const title = computed(() => t(catchUp.value ? 'goal.catchUpTitle' : 'goal.weekTitle'))
</script>

<template>
  <!-- compact header: week label + date span on the left, tracked / target on
       the right. The goal it is measured against is picked in the month row
       above it (MonthGoalRow). -->
  <div v-if="compact" class="goal-head">
    <span class="goal-title" data-test="goal-week-title">
      {{ title }}
      <span class="goal-range" data-test="goal-week-range">{{ weekRangeLabel }}</span>
    </span>
    <span class="goal-compact-total" data-test="goal-compact-total">
      {{ fmt.duration(weekBar.trackedMs) }}
      <span class="goal-target">/ {{ fmt.duration(weekBar.scaleMaxMs) }}</span>
    </span>
  </div>
  <!-- full header: week label + date span, then the big week total -->
  <div v-else class="goal-head">
    <span class="goal-title" data-test="goal-week-title">
      {{ title }}
      <span class="goal-range" data-test="goal-week-range">{{ weekRangeLabel }}</span>
    </span>
    <span class="goal-week-total" data-test="goal-week-total">{{ fmt.duration(weekMs) }}</span>
  </div>

  <WeekGoalBar
    :bar="weekBar"
    :compact="compact"
    :badge="barBadge"
    :by-now="byNow"
    :title="barTitle"
    :switch-label="switchLabel"
    @switch="switchView"
  />

  <!-- Week, in one line: what is still owed to each rung, with the rung's
       own weekly pace behind it. The bar above draws the same two facts. -->
  <div v-if="!compact && goalLines.length" class="strip" data-test="goal-remaining">
    <span
      v-for="l in goalLines"
      :key="l.id"
      class="strip-item"
      :data-test="`goal-remaining-${l.id}`"
    >
      <template v-if="l.reached">
        <Check class="strip-check" :size="13" :stroke-width="3" />
        <span class="strip-label">{{ $t('goal.targetReached', { label: l.name }) }}</span>
      </template>
      <template v-else>
        <span class="strip-value">+{{ l.time }}</span>
        <span class="strip-label">{{ $t('goal.toTargetShort', { label: l.name }) }}</span>
      </template>
      <span v-if="l.weeklyMs !== null" class="strip-aside">({{ fmt.duration(l.weeklyMs) }})</span>
    </span>
  </div>
</template>

<style scoped src="./goalStrip.css"></style>
<style scoped src="./goalHead.css"></style>
<style scoped>
.goal-week-total {
  font-size: 1.4rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
</style>
