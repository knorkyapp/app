<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronLeft, ChevronRight, ChevronsRight, FlaskConical } from '@lucide/vue'
import { monthKeyOf, monthPlan, trackedInMonth } from '@/utils/workGoal'
import { useMonthWorkingDays } from '@/composables/useMonthWorkingDays'
import { useMonthNav } from '@/composables/useMonthNav'
import { useSwipe } from '@/composables/useSwipe'
import { useSettingsStore } from '@/stores/settings'
import { useWorkingDaysStore } from '@/stores/workingDays'
import GoalSwitch from '@/components/GoalSwitch.vue'
import MonthGoalGrid from './MonthGoalGrid.vue'
import MonthGoalStats from './MonthGoalStats.vue'
import GoalHoursSlider from './GoalHoursSlider.vue'
import type { ClientGoal } from '@/domain/types'
import BaseButton from '@/components/ui/BaseButton.vue'

// The expanded card's month: one heading that says which month and which
// goal, the numbers that answer "where am I", then the calendar they came
// from. The arrows, or a swipe across the numbers and the calendar, step back
// through the months before this one, or ahead to the next to plan its days off.
const props = defineProps<{
  goal: ClientGoal
  goalName: string
  /** This month's tracked time, running timers included. */
  monthMs: number
  daily?: Map<string, number>
  choices: { id: string; name: string }[]
}>()
const emit = defineEmits<{ pick: [id: string] }>()

const settings = useSettingsStore()
const { t } = useI18n()

// "Custom" in the switch: the plan follows an hour figure from the slider
// instead of a saved goal, to try out what a different target would ask for.
// It lives only as long as this card is open; nothing is saved.
const CUSTOM_ID = 'custom'
const customOn = ref(false)
const customHours = ref(0)
const goalHours = computed(() => Math.max(1, Math.round(props.goal.minutes / 60)))
// room to try twice the goal, and never less than a full-time month
const sliderMax = computed(() => Math.max(200, goalHours.value * 2))

// a single goal has nothing to switch to, but still sits next to "Custom"
const switchChoices = computed(() => [
  ...(props.choices.length > 0 ? props.choices : [{ id: props.goal.id, name: props.goalName }]),
  // a flask: try a target out, nothing is kept
  { id: CUSTOM_ID, name: t('goal.customPick'), icon: FlaskConical },
])

function select(id: string) {
  if (id === CUSTOM_ID) {
    // each time it is switched on it starts from the goal it replaces
    if (!customOn.value) customHours.value = goalHours.value
    customOn.value = true
    return
  }
  customOn.value = false
  if (id !== props.goal.id) emit('pick', id)
}

const planGoal = computed<ClientGoal>(() =>
  customOn.value ? { ...props.goal, minutes: customHours.value * 60 } : props.goal,
)

// The card is rebuilt at most once a minute anyway; "now" is read once per
// recompute so every derived value agrees on which day it is.
const now = () => new Date()

const nav = useMonthNav(now)
const workingDays = useMonthWorkingDays(() => nav.month.value)
const workingDaysStore = useWorkingDaysStore()
const ownTimes = computed(() => workingDaysStore.ownTimesOf(monthKeyOf(nav.month.value)))

// this month's total is the live one the card is given; another month's is
// what its days add up to (none yet, for the month ahead)
const shownMs = computed(() =>
  nav.isCurrent.value ? props.monthMs : trackedInMonth(props.daily, monthKeyOf(nav.month.value)),
)

const plan = computed(() =>
  monthPlan(
    shownMs.value,
    planGoal.value,
    workingDays.value,
    props.daily,
    now(),
    nav.month.value,
    ownTimes.value,
  ),
)

const monthTitle = computed(() =>
  new Intl.DateTimeFormat(settings.locale, { month: 'long', year: 'numeric' }).format(
    nav.month.value,
  ),
)

// right brings in the month before, as paging back through a calendar does
const swipeArea = ref<HTMLElement | null>(null)
const swipe = useSwipe(swipeArea, () => ({
  ...(nav.canBack.value ? { right: nav.back } : {}),
  ...(nav.canForward.value ? { left: nav.forward } : {}),
}))
</script>

<template>
  <div class="pace" data-test="goal-pace">
    <div class="sec-head">
      <span class="month-nav">
        <span class="goal-title">{{ $t('goal.monthLabel') }}</span>
        <BaseButton
          variant="plain"
          class="nav-btn"
          :disabled="!nav.canBack.value"
          :aria-label="$t('goal.monthBack')"
          :title="$t('goal.monthBack')"
          data-test="goal-month-back"
          @click="nav.back"
        >
          <ChevronLeft :size="14" />
        </BaseButton>
        <BaseButton
          variant="plain"
          class="nav-btn"
          :disabled="!nav.canForward.value"
          :aria-label="$t('goal.monthForward')"
          :title="$t('goal.monthForward')"
          data-test="goal-month-forward"
          @click="nav.forward"
        >
          <ChevronRight :size="14" />
        </BaseButton>
        <BaseButton
          variant="plain"
          class="nav-btn"
          :disabled="nav.isCurrent.value"
          :aria-label="$t('goal.monthToCurrent')"
          :title="$t('goal.monthToCurrent')"
          data-test="goal-month-current"
          @click="nav.toCurrent"
        >
          <ChevronsRight :size="14" />
        </BaseButton>
        <span class="sec-month" data-test="goal-month-name" aria-live="polite">{{
          monthTitle
        }}</span>
      </span>
      <GoalSwitch
        :choices="switchChoices"
        :active-id="customOn ? CUSTOM_ID : goal.id"
        @select="select"
      />
    </div>
    <GoalHoursSlider v-if="customOn" v-model="customHours" :max="sliderMax" />

    <div
      ref="swipeArea"
      class="swipe-area"
      :style="{ '--swipe-x': `${swipe.offset.value.x}px` }"
      data-test="goal-month-swipe"
    >
      <MonthGoalStats :plan="plan" :month-ms="shownMs" :past="nav.isPast.value" />
      <MonthGoalGrid :days="plan.days" />
      <p class="grid-hint">{{ $t('goal.dayToggleHint') }}</p>
    </div>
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
/* "Month  < > >>  September 2026". The arrows sit together ahead of the
   name, whose length changes from month to month, and all three are always
   there: a second tap lands on the same arrow as the first, and the calendar
   below never shifts. */
.month-nav {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 2px;
  min-width: 0;
}
.month-nav .goal-title {
  margin-right: var(--space-1);
}
.month-nav .sec-month {
  margin-left: var(--space-1);
}
/* the arrows shed the global button fill: an icon, with a hover surface */
.nav-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.nav-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
}
.nav-btn:disabled {
  opacity: 0.35;
  cursor: default;
}
/* the numbers, the calendar and its footnote move as one under a finger */
.swipe-area {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  transform: translateX(var(--swipe-x, 0));
  transition: transform 0.15s ease;
}
.sec-month {
  text-transform: none;
  letter-spacing: normal;
  font-size: 0.72rem;
  font-weight: 600;
  color: var(--text);
}
/* how the grid is operated — a footnote to it, not a heading over it */
.grid-hint {
  margin: 0;
  font-size: 0.68rem;
  color: var(--text-muted);
}
@media (prefers-reduced-motion: reduce) {
  .swipe-area {
    transition: none;
  }
}
</style>
