<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { metDayShare, type MonthPlanDay } from '@/utils/workGoal'
import { weekdayIndex } from '@/utils/week'
import { useFormat } from '@/composables/useFormat'
import { useSettingsStore } from '@/stores/settings'
import { useWorkingDaysStore } from '@/stores/workingDays'
import { useToastsStore } from '@/stores/toasts'
import MonthGoalDay from './MonthGoalDay.vue'
import DayTimeDialog from './DayTimeDialog.vue'

// The month plan's calendar: a week per row, from the configured first day.
const props = defineProps<{ days: MonthPlanDay[] }>()

const { t } = useI18n()
const settings = useSettingsStore()
const workingDays = useWorkingDaysStore()
const toasts = useToastsStore()
const fmt = useFormat()

// localized short weekday names, starting on the week-start setting
// (2024-01-01 is a Monday, 2024-01-07 is a Sunday)
const weekdayNames = computed(() => {
  const f = new Intl.DateTimeFormat(settings.locale, { weekday: 'short' })
  const firstDay = fmt.weekStart.value === 'sunday' ? 7 : 1
  return Array.from({ length: 7 }, (_, i) => f.format(new Date(2024, 0, firstDay + i)))
})

// a tap switches the day in or out at once; a failed save puts it back and says so
async function toggle(dateKey: string) {
  try {
    await workingDays.toggle(dateKey)
  } catch (e) {
    toasts.show({ message: t('goal.dayToggleFailed', { message: (e as Error).message }) })
  }
}

// a long press opens the day's own time; saving it works like a tap does
const editing = ref<MonthPlanDay | null>(null)

async function saveOwnTime(minutes: number | null) {
  const day = editing.value
  editing.value = null
  if (!day) return
  try {
    await workingDays.setOwnTime(day.dateKey, minutes)
  } catch (e) {
    toasts.show({ message: t('goal.dayToggleFailed', { message: (e as Error).message }) })
  }
}

/** Which grid column a month-plan day's cell starts in, per the week-start setting. */
const columnOf = (d: { dateKey: string }) =>
  weekdayIndex(new Date(d.dateKey + 'T00:00'), fmt.weekStart.value) + 1

/**
 * Every day of the month. A day that has started reports the time tracked on
 * it; a working day still ahead reports the share to do; a day that is neither
 * reports nothing. Today is both at once — what is still left on it, and
 * underneath, its total so far.
 */
const cells = computed(() => {
  const df = new Intl.DateTimeFormat(settings.locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'numeric',
  })
  // the pencil's name says which day it edits: "Set own time for Monday 2 November"
  const dayName = new Intl.DateTimeFormat(settings.locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  })
  return props.days.map((d) => {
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
    if (d.ownMs !== null) parts.push(`${fmt.duration(d.ownMs)} ${t('goal.dayOwn')}`)
    if (!d.isWorking) parts.push(t('goal.dayOff'))
    if (won) parts.push(t('goal.dayShareMet'))

    const editLabel = t('goal.dayEdit', { day: dayName.format(new Date(`${d.dateKey}T00:00`)) })
    return { ...d, amount, sub, won, title: parts.join(' · '), editLabel }
  })
})
</script>

<template>
  <div class="pace-grid" data-test="goal-month-grid">
    <span v-for="(n, i) in weekdayNames" :key="i" class="grid-weekday">{{ n }}</span>
    <MonthGoalDay
      v-for="d in cells"
      :key="d.dateKey"
      :day="d"
      :column="d.dayOfMonth === 1 ? columnOf(d) : undefined"
      @toggle="toggle(d.dateKey)"
      @edit="editing = d"
    />
    <DayTimeDialog
      v-if="editing"
      :date-key="editing.dateKey"
      :own-minutes="editing.ownMs === null ? null : Math.round(editing.ownMs / 60_000)"
      :start-ms="editing.shareMs === null ? null : Math.round(editing.shareMs / 60_000) * 60_000"
      :tracked-ms="editing.trackedMs"
      :is-past="editing.isPast"
      @save="saveOwnTime"
      @cancel="editing = null"
    />
  </div>
</template>

<style scoped>
.pace-grid {
  display: grid;
  grid-template-columns: repeat(7, 1fr);
  gap: var(--space-1);
}
/* a cell: the day (MonthGoalDay) and its pencil, placed over its corner;
   a grid of one, so the day fills the cell */
.pace-grid :deep(.day-slot) {
  position: relative;
  display: grid;
  min-width: 0;
}
.grid-weekday {
  font-size: 0.62rem;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  text-align: center;
  color: var(--text-muted);
}
</style>
