<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, ChevronDown, ChevronUp, CircleCheck } from '@lucide/vue'
import {
  computeWorkGoal,
  weekRange,
  lastDayOf,
  monthDays,
  defaultWorkingDays,
  monthPlan,
  metDayShare,
} from '@/utils/workGoal'
import { weekdayIndex } from '@/utils/week'
import { useFormat } from '@/composables/useFormat'
import { useHeightTransition } from '@/composables/useHeightTransition'
import { useSettingsStore } from '@/stores/settings'
import { useViewStore } from '@/stores/view'
import GoalSwitch from '@/components/GoalSwitch.vue'
import type { ClientGoal } from '@/domain/types'

const props = defineProps<{
  goals: ClientGoal[]
  weekMs: number
  monthMs: number
  compact?: boolean
  daily?: Map<string, number>
  /** Render the expand/collapse chevron (parent owns the expanded state). */
  toggleable?: boolean
}>()

const emit = defineEmits<{ toggle: [] }>()
// compact and full are different content, so the height between them is animated
const body = ref<HTMLElement | null>(null)
useHeightTransition(body, () => props.compact)

const { t } = useI18n()
const settings = useSettingsStore()
const viewState = useViewStore()

const view = computed(() => computeWorkGoal(props.weekMs, props.monthMs, props.goals))
const fmt = useFormat()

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
const pct = (frac: number) => `${(frac * 100).toFixed(2)}%`

/** An unlabelled goal is named by its rank, which is all a bare threshold needs. */
const nameOf = (m: { label: string }, i: number) => m.label || t('goal.defaultLabel', { n: i + 1 })

const goalLines = computed(() =>
  view.value.weekly.markers.map((m, i) => ({
    id: m.id,
    name: nameOf(m, i),
    reached: m.reached,
    time: fmt.duration(m.remainingMs),
  })),
)

const sortedGoals = computed(() => [...props.goals].sort((a, b) => a.minutes - b.minutes))

/** Goals as pickable chips; the name fallback matches the rest of the card. */
const goalChoices = computed(() =>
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
  return list.find((g) => props.monthMs < monthlyMs(g)) ?? list[list.length - 1]
})

/**
 * The bar's own view of the week. The expanded card draws the whole ladder, so
 * it scales to the largest goal; the collapsed card has only the bar to say it
 * with, so it scales to the goal the switch has picked and keeps just the rungs
 * below it. Without a pick — or without goals — the two are the same thing.
 */
const weekBar = computed(() => {
  const g = activeGoal.value
  if (!props.compact || !g) return view.value.weekly
  const upToActive = sortedGoals.value.filter((x) => x.minutes <= g.minutes)
  return computeWorkGoal(props.weekMs, props.monthMs, upToActive).weekly
})

/**
 * What the collapsed card still owes you, as one number riding the bar: the
 * time left to the next goal not yet met, or a tick once they all are. The
 * rungs below and above it are the marks on the bar, so they need no sentence.
 */
const barBadge = computed(() => {
  const { markers, fillFrac } = weekBar.value
  if (!markers.length) return null
  const next = markers.find((m) => !m.reached)
  return {
    // empty text means "all reached" — the badge shows a tick instead
    text: next ? `+${fmt.duration(next.remainingMs)}` : '',
    frac: fillFrac,
    // past two thirds there is no empty track left to write on, so the label
    // moves inside the fill and hangs off its edge instead
    inside: fillFrac > 0.66,
  }
})

/** The whole ladder, on hover — the bar itself only shows the next rung. */
const barTitle = computed(() =>
  goalLines.value
    .map((l) =>
      l.reached
        ? t('goal.targetReached', { label: l.name })
        : t('goal.toTarget', { remaining: l.time, label: l.name }),
    )
    .join(' · '),
)

// localized short weekday names, starting on the week-start setting
// (2024-01-01 is a Monday, 2024-01-07 is a Sunday)
const weekdayNames = computed(() => {
  const f = new Intl.DateTimeFormat(settings.locale, { weekday: 'short' })
  const firstDay = fmt.weekStart.value === 'sunday' ? 7 : 1
  return Array.from({ length: 7 }, (_, i) => f.format(new Date(2024, 0, firstDay + i)))
})

/** Which grid column a month-plan day's cell starts in, per the week-start setting. */
const columnOf = (d: { dateKey: string }) =>
  weekdayIndex(new Date(d.dateKey + 'T00:00'), fmt.weekStart.value) + 1

// ---- month plan -------------------------------------------------------------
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
  monthPlan(props.monthMs, activeGoal.value, viewState.workingDays, props.daily, now()),
)

const monthTitle = computed(() =>
  new Intl.DateTimeFormat(settings.locale, { month: 'long', year: 'numeric' }).format(now()),
)

const activeGoalName = computed(() => {
  const g = activeGoal.value
  if (!g) return ''
  return nameOf(g, sortedGoals.value.indexOf(g))
})

/**
 * Every day of the month. A day that has started reports the time tracked on
 * it; a working day still ahead reports the share to do; a day that is neither
 * reports nothing. Today is both at once — what is still left on it, and
 * underneath, its total so far.
 */
const monthGrid = computed(() => {
  if (!activeGoal.value) return null
  const df = new Intl.DateTimeFormat(settings.locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'numeric',
  })
  return plan.value.days.map((d) => {
    const started = d.isPast || d.isToday
    // only today shows two numbers: what is still to do leads, because that is
    // the question the cell is looked at for, and the total so far sits under
    // it. A past day has no share left; a future day's single number is the share.
    const twoLines = d.isToday && d.planMs !== null
    const amount = twoLines
      ? `+${fmt.duration(d.planMs as number)}`
      : started
        ? fmt.duration(d.trackedMs)
        : d.planMs === null
          ? '–'
          : fmt.duration(d.planMs)
    const sub = twoLines ? fmt.duration(d.trackedMs) : null

    // a day that carried its share is marked, not just tinted
    const won = metDayShare(d.tier)

    const parts = [df.format(new Date(d.dateKey))]
    if (started) parts.push(`${fmt.duration(d.trackedMs)} ${t('goal.dayTracked')}`)
    if (d.planMs !== null) parts.push(`${fmt.duration(d.planMs)} ${t('goal.dayPlanned')}`)
    if (!d.isWorking) parts.push(t('goal.dayOff'))
    if (won) parts.push(t('goal.dayShareMet'))

    return { ...d, amount, sub, won, title: parts.join(' · ') }
  })
})
</script>

<template>
  <div class="card goal" :class="{ compact, toggleable }">
    <!-- the height of this box is animated when the variant changes -->
    <div ref="body" class="stack goal-body">
      <!-- compact header: week label + date span on the left, tracked / target on the right -->
      <div v-if="compact" class="goal-head">
        <span class="goal-title">
          {{ $t('goal.weekTitle') }}
          <span class="goal-range" data-test="goal-week-range">{{ weekRangeLabel }}</span>
        </span>
        <!-- which goal the bar below is measured against; the expanded card
             carries the same switch over its month plan -->
        <GoalSwitch
          v-if="goalChoices.length > 1"
          class="head-switch"
          :choices="goalChoices"
          :active-id="activeGoal?.id ?? null"
          @select="settings.workGoalId = $event"
        />
        <span class="goal-compact-total" data-test="goal-compact-total">
          {{ fmt.duration(weekBar.trackedMs) }}
          <span class="goal-target">/ {{ fmt.duration(weekBar.scaleMaxMs) }}</span>
        </span>
      </div>
      <!-- full header: week label + date span, then the big week total -->
      <div v-else class="goal-head">
        <span class="goal-title">
          {{ $t('goal.weekTitle') }}
          <span class="goal-range" data-test="goal-week-range">{{ weekRangeLabel }}</span>
        </span>
        <span class="goal-week-total" data-test="goal-week-total">{{
          fmt.duration(view.weekly.trackedMs)
        }}</span>
      </div>

      <div
        class="bar"
        :class="`zone-${weekBar.zone}`"
        data-test="goal-bar"
        :title="compact ? barTitle : undefined"
      >
        <div class="fill" data-test="goal-fill" :style="{ width: pct(weekBar.fillFrac) }" />
        <div
          v-for="m in weekBar.markers"
          :key="m.id"
          class="marker"
          :class="{ last: m.frac === 1 }"
          data-test="goal-marker"
          :style="{ left: pct(m.frac) }"
        />
        <!-- collapsed card: the remaining time sits on the bar, at the point it
             is counted from, rather than as a line of prose beneath it -->
        <span
          v-if="compact && barBadge"
          class="bar-badge"
          :class="{ inside: barBadge.inside }"
          data-test="goal-bar-badge"
          :style="{ left: pct(barBadge.frac) }"
        >
          <template v-if="barBadge.text">{{ barBadge.text }}</template>
          <Check v-else :size="11" :stroke-width="3" data-test="goal-bar-done" />
        </span>
      </div>

      <!-- Week, in one line: what is still owed to each rung, with the rung's
           own weekly pace behind it. The bar above draws the same two facts. -->
      <div v-if="!compact && goalLines.length" class="strip" data-test="goal-remaining">
        <span
          v-for="(l, i) in goalLines"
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
          <span class="strip-aside">({{ fmt.duration(view.weekly.markers[i].weeklyMs) }})</span>
        </span>
      </div>

      <div v-if="!compact && monthGrid" class="rule" />

      <!-- Month: one heading that says which month and which goal, the five
           numbers that answer "where am I", then the calendar they came from. -->
      <div v-if="!compact && monthGrid" class="pace" data-test="goal-pace">
        <div class="sec-head">
          <span class="goal-title">
            {{ $t('goal.monthLabel') }}
            <span class="sec-month" data-test="goal-month-name">{{ monthTitle }}</span>
          </span>
          <GoalSwitch
            v-if="goalChoices.length > 1"
            :choices="goalChoices"
            :active-id="activeGoal?.id ?? null"
            @select="settings.workGoalId = $event"
          />
          <!-- one goal: nothing to switch between, but the plan still belongs
               to it by name -->
          <span v-else class="sec-goal">{{ activeGoalName }}</span>
        </div>

        <div class="strip stats" data-test="goal-month-stats">
          <span class="strip-item">
            <span class="strip-value" data-test="goal-stat-tracked">{{
              fmt.duration(view.monthly.trackedMs)
            }}</span>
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

        <div class="pace-grid" data-test="goal-month-grid">
          <span v-for="(n, i) in weekdayNames" :key="i" class="grid-weekday">{{ n }}</span>
          <button
            v-for="d in monthGrid"
            :key="d.dateKey"
            type="button"
            class="day-card pace-cell"
            :class="[
              d.isPast ? `tier-${d.tier}` : null,
              { today: d.isToday, off: !d.isWorking, past: d.isPast },
            ]"
            :data-test="`goal-month-day-${d.dateKey}`"
            :title="d.title"
            :aria-pressed="d.isWorking"
            :style="d.dayOfMonth === 1 ? { gridColumnStart: columnOf(d) } : undefined"
            @click="viewState.toggleWorkingDay(d.dateKey)"
          >
            <span class="pace-day-head">
              <span class="pace-day-num">{{ d.dayOfMonth }}</span>
            </span>
            <!-- this day carried its share of the month; the tint says the same
                 thing, and colour alone should never have to. It sits in the
                 corner, out of the numbers' way, so it costs the cell no room. -->
            <CircleCheck v-if="d.won" class="day-won" :size="14" data-test="goal-month-won" />
            <span class="day-time" :class="{ 'day-today': d.isToday }">{{ d.amount }}</span>
            <!-- always rendered, blank unless today: three line boxes on every
                 cell is what keeps the rows the same height -->
            <span class="day-sub" data-test="goal-month-sub">{{ d.sub ?? '' }}</span>
          </button>
        </div>
        <p class="grid-hint">{{ $t('goal.dayToggleHint') }}</p>
      </div>
    </div>
    <button
      v-if="toggleable"
      type="button"
      class="goal-toggle"
      :data-test="compact ? 'goal-expand' : 'goal-collapse'"
      :aria-expanded="!compact"
      :aria-label="compact ? $t('goal.expandHint') : $t('goal.collapseHint')"
      :title="compact ? $t('goal.expandHint') : $t('goal.collapseHint')"
      @click="emit('toggle')"
    >
      <ChevronDown v-if="compact" :size="14" />
      <ChevronUp v-else :size="14" />
    </button>
  </div>
</template>

<style scoped>
.goal {
  position: relative; /* anchors the chevron to the bottom border */
  transition: padding 0.22s ease;
}
.goal-body {
  gap: var(--space-3);
}
/* compact variant: lean strip for the Tasks page */
.goal.compact {
  padding: var(--space-2) var(--space-4);
}
.goal.compact .goal-body {
  gap: var(--space-2);
}
/* the protruding half of the chevron needs room before whatever follows */
.goal.toggleable {
  margin-bottom: var(--space-2);
}
/* ...and its upper half must land in padding, not on the last line of text */
.goal.toggleable.compact {
  padding-bottom: var(--space-3);
}
/* the collapsed bar carries a label, so it is a meter rather than a rule */
.goal.compact .bar {
  height: 16px;
}
.goal.compact .marker {
  height: 20px;
}
.goal-compact-total {
  font-size: 0.95rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
/* chevron disclosure, centred on and straddling the card's bottom border */
.goal-toggle {
  position: absolute;
  bottom: 0;
  left: 50%;
  transform: translate(-50%, 50%);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface);
  color: var(--text-muted);
  cursor: pointer;
  transition:
    color 0.12s ease,
    border-color 0.12s ease;
}
.goal-toggle:hover {
  border-color: color-mix(in srgb, var(--primary) 35%, var(--border));
  color: var(--text);
}
.goal-toggle:focus-visible {
  outline: none;
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--text) 45%, transparent);
}
@media (prefers-reduced-motion: reduce) {
  .goal,
  .goal-toggle {
    transition: none;
  }
}
/* One row of numbers, read as "value, then what it is" — the same shape the
   dashboard stat bar uses, so a figure looks the same wherever it appears.
   Serves both the week line and the month stats. */
.strip {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-3);
  font-size: 0.75rem;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}
.strip-item {
  display: flex;
  align-items: baseline;
  gap: var(--space-1);
  min-width: 0;
}
/* hairline between neighbours, so the eye groups each value with its own label */
.strip-item + .strip-item {
  padding-left: var(--space-3);
  border-left: 1px solid var(--border);
}
.strip-value {
  font-size: 0.85rem;
  font-weight: 700;
  color: var(--text);
}
.strip-label {
  white-space: nowrap;
}
/* the secondary figure behind a label — the goal's own weekly pace */
.strip-aside {
  opacity: 0.7;
}
.strip-check {
  align-self: center;
  color: var(--text);
}
/* section rule: week above it, month below */
.rule {
  height: 1px;
  background: var(--border);
}
.goal-target {
  color: var(--text-muted);
  font-weight: 600;
}
.goal-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}
.goal-title {
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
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
.goal-week-total {
  font-size: 1.4rem;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
}
.bar {
  position: relative;
  height: 12px;
  border-radius: 999px;
  background: var(--surface-hover);
  overflow: hidden;
}
.fill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.2s ease;
  background: var(--primary);
}
.bar.zone-under-min .fill {
  background: #e8a13c; /* amber */
}
.bar.zone-exceeded .fill {
  background: #8b5cf6; /* accent (non-green) */
}
/* markers and the badge sit above the fill; keep them visible by not clipping */
.bar {
  overflow: visible;
}
/* The one number the collapsed card still spells out, anchored to the fill
   edge: everything left of it is done, and this is what is left to the next
   goal. It has no pointer events so the bar's own tooltip stays reachable. */
.bar-badge {
  position: absolute;
  top: 50%;
  display: inline-flex;
  align-items: center;
  margin-left: var(--space-1);
  transform: translateY(-50%);
  font-size: 0.62rem;
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
  pointer-events: none;
}
/* no empty track left to write on — hang the label inside the fill instead */
.bar-badge.inside {
  margin-left: calc(var(--space-1) * -1);
  transform: translate(-100%, -50%);
  color: var(--on-primary);
}
/* on the amber fill white would wash out; on violet it is the readable one */
.bar.zone-under-min .bar-badge.inside {
  color: #4a2e05;
}
.bar.zone-exceeded .bar-badge.inside {
  color: #fff;
}
.marker {
  position: absolute;
  top: -2px;
  width: 2px;
  height: 16px;
  transform: translateX(-1px);
  background: var(--text);
  opacity: 0.55;
}
.marker.last {
  opacity: 0.85;
}
.day-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
  padding: var(--space-1) 2px;
  border: 1px solid transparent;
  border-radius: var(--radius-sm);
  background: var(--surface-hover);
  min-width: 0;
}
.day-time {
  font-size: 0.7rem;
  font-variant-numeric: tabular-nums;
  color: var(--text);
}
/* A day that carried its share, in the cell's own tier colour so the tick
   belongs to the day it sits on rather than floating over it. Pinned to the
   bottom-left corner: out of the way of the numbers, and on the same spot in
   every cell, so a glance down a week reads as a row of ticks. */
.day-won {
  position: absolute;
  left: 3px;
  bottom: 3px;
  color: inherit;
  opacity: 1;
}
.day-card.today {
  border-color: var(--primary);
}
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
.pace-grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: var(--space-1);
}
.grid-weekday {
  font-size: 0.62rem;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  text-align: center;
  color: var(--text-muted);
}
/* a real <button>, so the global button fill has to be undone here; the tier
   rules below re-colour it where a past day earned it */
.pace-cell {
  position: relative; /* anchors the share tick to the cell's corner */
  padding: var(--space-1) 2px;
  gap: 1px;
  font: inherit;
  color: var(--text);
  cursor: pointer;
  transition:
    border-color 0.12s ease,
    background 0.12s ease;
}
.pace-cell:hover {
  border-color: color-mix(in srgb, var(--primary) 45%, var(--border));
}
.pace-cell:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--text) 45%, transparent);
}
/* the day number's own line, held at a fixed height so every row lines up */
.pace-day-head {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 2px;
  min-height: 12px;
}
.pace-day-num {
  font-size: 0.62rem;
  line-height: 1.1;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}
/* a day the user has switched off: hollow, like a free day */
.pace-cell.off {
  background: color-mix(in srgb, var(--text-muted) 14%, var(--surface));
}
.pace-cell.off .day-time {
  color: var(--text-muted);
  opacity: 0.6;
}
.pace-cell.off .pace-day-num {
  opacity: 0.55;
}
/* A past day reports what was tracked, so its tier outranks the free-day tint:
   the hours happened whether or not the day counts towards the plan. These sit
   after .off deliberately — equal specificity, later wins. */
.pace-cell.tier-partial {
  background: color-mix(in srgb, #e8a13c 20%, var(--surface));
  color: #b8791f;
}
.pace-cell.tier-full {
  background: color-mix(in srgb, var(--success) 20%, var(--surface));
  color: var(--success);
}
.pace-cell.tier-over {
  background: color-mix(in srgb, #8b5cf6 20%, var(--surface));
  color: #7c4ddb;
}
.pace-cell.tier-partial .day-time,
.pace-cell.tier-full .day-time,
.pace-cell.tier-over .day-time {
  color: inherit;
  opacity: 1;
}
/* What today still asks for is the one number in the grid worth finding at a
   glance, so it is the only bold one — and it takes full contrast rather than
   the tier colour the rest of its cell wears. */
.pace-cell .day-time.day-today {
  font-size: 0.8rem;
  font-weight: 700;
  color: var(--text);
  opacity: 1;
}
/* a firmer ring than the 1px border every other cell shares */
.pace-cell.today {
  box-shadow: inset 0 0 0 1px var(--primary);
}
.pace-cell.today:focus-visible {
  box-shadow:
    inset 0 0 0 1px var(--primary),
    0 0 0 2px color-mix(in srgb, var(--text) 45%, transparent);
}
/* Today's second number: the total so far, under what is still to do. The
   element is on every cell and empty on most of them — an empty block is 0px
   tall, so the reserved line has to be asked for explicitly. */
.day-sub {
  font-size: 0.62rem;
  line-height: 1.1;
  /* one line of this element's own text — 1.1em resolves to exactly the
     line-height above, and unlike `1lh` it works everywhere */
  min-height: 1.1em;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}
.pace-cell.tier-partial .day-sub,
.pace-cell.tier-full .day-sub,
.pace-cell.tier-over .day-sub {
  color: inherit;
  opacity: 0.75;
}
/* history is dimmer than the plan ahead — it is context, not a to-do */
.pace-cell.past .pace-day-num {
  opacity: 0.75;
}
.pace-cell.past.tier-none .day-time {
  color: var(--text-muted);
  opacity: 0.6;
}
@media (prefers-reduced-motion: reduce) {
  .pace-cell {
    transition: none;
  }
}
</style>
