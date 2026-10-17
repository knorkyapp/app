<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check } from '@lucide/vue'
import { weekGoalFrom, weekRange, lastDayOf } from '@/utils/workGoal'
import {
  catchUpWeekTargets,
  plainWeekTargets,
  weekWorkingDays,
  type WeekTarget,
} from '@/utils/weekCatchUp'
import { useFormat } from '@/composables/useFormat'
import { useMonthWorkingDays } from '@/composables/useMonthWorkingDays'
import { useSettingsStore } from '@/stores/settings'
import GoalSwitch from '@/components/GoalSwitch.vue'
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
  choices: { id: string; name: string }[]
  activeGoal: ClientGoal | null
  nameOf: (m: { label: string }, i: number) => string
}>()
const emit = defineEmits<{ pick: [id: string] }>()

const { t } = useI18n()
const settings = useSettingsStore()
const fmt = useFormat()

const workingDays = useMonthWorkingDays()
const catchUp = computed(() => settings.workGoalBar === 'catchUp')
function switchView(): void {
  settings.workGoalBar = catchUp.value ? 'week' : 'catchUp'
}

/** Each goal as this week's target, in the view the bar is in. */
const targets = computed<WeekTarget[]>(() => {
  const now = new Date()
  const week = weekRange(now, fmt.weekStart.value)
  const { weekMs, monthMs, goals } = props
  return catchUp.value
    ? catchUpWeekTargets(weekMs, monthMs, goals, workingDays.value, now, week)
    : plainWeekTargets(goals, weekWorkingDays(week, workingDays.value, now))
})
// the whole ladder, scaled to the largest goal
const ladder = computed(() => weekGoalFrom(props.weekMs, targets.value))

// the span of the current week, from the configured first day, e.g. "6.–12. Juli" / "Jul 6 – 12"
const weekRangeLabel = computed(() => {
  const range = weekRange(new Date(), fmt.weekStart.value)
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
    weeklyMs: m.weeklyMs,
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
    props.weekMs,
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
  <!-- compact header: week label + date span on the left, tracked / target on the right -->
  <div v-if="compact" class="goal-head">
    <span class="goal-title">
      {{ title }}
      <span class="goal-range" data-test="goal-week-range">{{ weekRangeLabel }}</span>
    </span>
    <!-- which goal the bar below is measured against; the expanded card
         carries the same switch over its month plan -->
    <GoalSwitch
      v-if="choices.length > 1"
      class="head-switch"
      :choices="choices"
      :active-id="activeGoal?.id ?? null"
      @select="emit('pick', $event)"
    />
    <span class="goal-compact-total" data-test="goal-compact-total">
      {{ fmt.duration(weekBar.trackedMs) }}
      <span class="goal-target">/ {{ fmt.duration(weekBar.scaleMaxMs) }}</span>
    </span>
  </div>
  <!-- full header: week label + date span, then the big week total -->
  <div v-else class="goal-head">
    <span class="goal-title">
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
      <span class="strip-aside">({{ fmt.duration(l.weeklyMs) }})</span>
    </span>
  </div>
</template>

<style scoped src="./goalStrip.css"></style>
<style scoped>
.goal-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}
.goal-range {
  margin-left: var(--space-1);
  text-transform: none;
  letter-spacing: normal;
  font-weight: 500;
  color: var(--text-muted);
  opacity: 0.8;
}
/* the switch belongs to the week label on its left, not to the total on the
   right, so it takes the header's slack rather than sharing it */
.head-switch {
  align-self: center;
  margin-left: var(--space-3);
  margin-right: auto;
}
.goal-compact-total {
  font-size: 0.95rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.goal-target {
  color: var(--text-muted);
  font-weight: 600;
}
.goal-week-total {
  font-size: 1.4rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
</style>
