<script setup lang="ts">
import { computed, ref } from 'vue'
import VueCal from 'vue-cal'
import 'vue-cal/dist/vuecal.css'
import deLocale from 'vue-cal/dist/i18n/de.es.js'
import enLocale from 'vue-cal/dist/i18n/en.es.js'
import { useSettingsStore } from '@/stores/settings'
import { useFormat } from '@/composables/useFormat'
import { useIsPhone } from '@/composables/useIsPhone'
import {
  mergeOverlappingEvents,
  buildDayCountEvents,
  totalMsBetween,
  type CalEvent,
} from '@/utils/calendarEvents'
import { localDateKey } from '@/utils/contributions'
import { DEFAULT_START_MINUTES } from '@/utils/manualEntry'

const props = withDefaults(
  defineProps<{
    events: CalEvent[]
    clickable?: boolean
    height?: string
    /** summary mode: week = merged blocks, month = per-day task count (uniform cells) */
    summary?: boolean
    /** label for a merged block's distinct-task count (summary + week) */
    taskLabel?: (count: number) => string
    /** a click on a day asks to add time there (`addTime`) */
    addable?: boolean
    /** time worked per local day ("YYYY-MM-DD" → ms): shown on the days and the week */
    dayTotals?: Map<string, number>
  }>(),
  {
    clickable: false,
    height: '560px',
    summary: false,
    taskLabel: undefined,
    addable: false,
    dayTotals: undefined,
  },
)
const emit = defineEmits<{
  select: [string]
  /** `durationMs` when a span was dragged out, not when a point was clicked */
  addTime: [dayKey: string, startMinutes: number, durationMs?: number]
}>()

const settings = useSettingsStore()
const fmt = useFormat()
// vue-cal translates its own UI (view buttons, weekday/month names) from a locale object
const calLocale = computed(() => (settings.locale === 'de' ? deLocale : enLocale))
const startOnSunday = computed(() => fmt.weekStart.value === 'sunday')
const twelveHour = computed(() => fmt.twelveHour.value)

// A phone has no room for seven day columns ("4 Aufgab"): it opens on one day,
// with the week and month a tap away. The month's day boxes show only the
// count there ("2", not "2 Au…").
const isPhone = useIsPhone()
const firstView = isPhone.value ? 'day' : 'week'
const disabledViews = isPhone.value ? ['years', 'year'] : ['years', 'year', 'day']

const currentView = ref(firstView)
function onViewChange(e: { view?: string }) {
  if (e?.view) currentView.value = e.view
}

const toVc = (list: CalEvent[]) =>
  list.map((e) => ({ start: e.start, end: e.end, title: e.title, taskId: e.taskId }))

const labelFor = computed(() => props.taskLabel ?? ((n: number) => String(n)))

// vue-cal accepts Date start/end and preserves custom props (taskId) on the event.
// Month view (both modes): one labeled "N tasks" box per day. Week view: summary =
// merged blocks, detail = individual (clickable) events.
const vcEvents = computed(() => {
  if (currentView.value === 'month') {
    const label = isPhone.value ? (n: number) => String(n) : labelFor.value
    return toVc(buildDayCountEvents(props.events, label))
  }
  if (props.summary) return toVc(mergeOverlappingEvents(props.events, labelFor.value))
  return toVc(props.events)
})

// Time worked, beside the week's title (the day's on a phone's day view) and
// under each day's name. Nothing where no time was worked. The month view
// shows task counts, not hours.
function workedBetween(view: { id: string; startDate: Date; endDate: Date }): string | null {
  if (!props.dayTotals || (view.id !== 'week' && view.id !== 'day')) return null
  const ms = totalMsBetween(props.dayTotals, view.startDate, view.endDate)
  return ms > 0 ? fmt.duration(ms, { dropZeroMinutes: true }) : null
}
function workedOn(date: Date | undefined): string | null {
  const ms = date && props.dayTotals ? (props.dayTotals.get(localDateKey(date)) ?? 0) : 0
  return ms > 0 ? fmt.duration(ms, { dropZeroMinutes: true }) : null
}

function onEventClick(event: { taskId?: string; start?: Date }) {
  if (props.clickable && event?.taskId) emit('select', event.taskId)
  // a month day's "N tasks" box fills most of the day: clicking it is clicking the day
  else if (props.addable && currentView.value === 'month' && event?.start)
    emit('addTime', localDateKey(event.start), DEFAULT_START_MINUTES)
}

// vue-cal hands over the time under the cursor. The week and day views have a
// clock, so the entry starts there, on the quarter hour before it; a month
// day has none, so it starts at the usual hour.
function onCellClick(payload: Date | { date: Date }) {
  // the browser's click that ends a drag is not a click of its own
  if (!props.addable || Date.now() - draggedAt < 500) return
  const date = payload instanceof Date ? payload : payload.date
  const minutes =
    currentView.value === 'month'
      ? DEFAULT_START_MINUTES
      : Math.floor((date.getHours() * 60 + date.getMinutes()) / 15) * 15
  emit('addTime', localDateKey(date), minutes)
}

// Dragging down a day in the week or day view marks when the work started and
// ended. Not on a phone: there the same finger movement scrolls the day.
const dragToAdd = computed(() => props.addable && !isPhone.value)
const editable = computed(() =>
  dragToAdd.value
    ? { create: true, title: false, drag: false, resize: false, delete: false }
    : false,
)
// vue-cal draws the span as an event of its own while it is dragged; it goes
// again once the form has what it marked, and the saved entry takes its place
let removeDraft: (() => void) | null = null
let draggedAt = 0
function onEventCreate(_event: unknown, remove: () => void) {
  removeDraft = remove
  return true
}
function onDragCreate(event: { start: Date; end: Date }) {
  removeDraft?.()
  removeDraft = null
  draggedAt = Date.now()
  const start = event.start.getHours() * 60 + event.start.getMinutes()
  const minutes = Math.round((event.end.getTime() - event.start.getTime()) / 60_000)
  emit('addTime', localDateKey(event.start), start, minutes * 60_000)
}
</script>

<template>
  <VueCal
    class="app-cal"
    :class="{ clickable, summary, addable }"
    :style="{ height }"
    :active-view="firstView"
    :locale="calLocale"
    :disable-views="disabledViews"
    :events="vcEvents"
    events-on-month-view="short"
    :time-from="6 * 60"
    :time-to="22 * 60"
    :time-step="60"
    :time-cell-height="52"
    :min-event-width="0"
    :start-week-on-sunday="startOnSunday"
    :twelve-hour="twelveHour"
    :dblclick-to-navigate="!addable"
    :editable-events="editable"
    :drag-to-create-event="dragToAdd"
    :cell-click-hold="false"
    :snap-to-time="15"
    :on-event-create="onEventCreate"
    @cell-click="onCellClick"
    @event-drag-create="onDragCreate"
    @event-click="onEventClick"
    @view-change="onViewChange"
  >
    <template #title="{ title, view }">
      {{ title
      }}<span
        v-if="workedBetween(view)"
        class="worked worked-total"
        :title="$t('calendar.worked', { duration: workedBetween(view) })"
        >· {{ workedBetween(view) }}</span
      >
    </template>
    <!-- vue-cal's own heading, with the day's worked time under it; the
         full/small/xsmall names are vue-cal's, which shows the one that fits -->
    <template #weekday-heading="{ heading, view }">
      <span class="day-name">
        <span class="full">{{ heading.label }}</span>
        <span class="small">{{ heading.label.slice(0, 3) }}</span>
        <span class="xsmall">{{ heading.label.slice(0, 1) }}</span>
        <template v-if="view.id === 'week' && heading.date"
          >&nbsp;{{ heading.date.getDate() }}</template
        >
      </span>
      <span
        v-if="view.id === 'week' && workedOn(heading.date)"
        class="worked"
        :title="$t('calendar.worked', { duration: workedOn(heading.date) })"
        >{{ workedOn(heading.date) }}</span
      >
    </template>
  </VueCal>
</template>

<style scoped>
.app-cal {
  font: inherit;
}
/* hide vue-cal's "no events" placeholder text */
.app-cal :deep(.vuecal__no-event) {
  display: none;
}
/* theme vue-cal to the app tokens (neutral, no green) */
.app-cal :deep(.vuecal__title-bar) {
  background: transparent;
  font-weight: 600;
}
/* The title and its arrows are buttons, and the app's button style is white
   text on the primary colour. With vue-cal's own background cleared they were
   white on white: the week could not be changed. Plain text, as vue-cal means. */
.app-cal :deep(.vuecal__title-bar button) {
  padding: var(--space-1) var(--space-2);
  background: none;
  border: none;
  color: var(--text);
  font-weight: 600;
}
.app-cal :deep(.vuecal__title-bar button:hover) {
  filter: none;
  color: var(--primary);
}
/* time worked: the week's beside its title, a day's under its name */
/* names on one line across the week, with or without a time under them */
.app-cal :deep(.vuecal__heading .weekday-label) {
  flex-direction: column;
  justify-content: flex-start;
  padding-top: 0.4em;
  line-height: 1.2;
}
/* a row, as vue-cal's own label is: it shows the name that fits as a block */
.day-name {
  display: flex;
  justify-content: center;
}
.worked {
  display: block;
  /* room between the day's name and its time, so the two never touch */
  margin-top: 0.3em;
  font-size: 0.72rem;
  font-weight: 600;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.worked-total {
  display: inline;
  margin-left: 0.4em;
  font-size: 0.8em;
}
.app-cal :deep(.vuecal__arrow) {
  min-width: 44px;
  min-height: 44px;
}
/* today: neutral wash so it reads distinct from the primary-tinted event boxes */
.app-cal :deep(.vuecal__cell--today),
.app-cal :deep(.vuecal__cell--current) {
  background: color-mix(in srgb, var(--text) 8%, transparent);
}
/* month view: uniform day cells; each day shows a single "N tasks" box */
.app-cal :deep(.vuecal--month-view .vuecal__cell) {
  height: 88px;
}
.app-cal :deep(.vuecal--month-view .vuecal__event) {
  margin: 2px 4px;
  padding: 2px 6px;
  text-align: center;
  font-weight: 600;
}
.app-cal :deep(.vuecal__event) {
  background: var(--primary-soft);
  color: var(--text);
  border: 1px solid color-mix(in srgb, var(--primary) 40%, transparent);
  border-radius: 4px;
  /* keep very short events readable (Gmail-style min height) instead of a hairline */
  min-height: 22px;
  overflow: hidden;
}
.app-cal.clickable :deep(.vuecal__event) {
  cursor: pointer;
}
.app-cal.addable :deep(.vuecal__cell) {
  cursor: copy;
}
.app-cal :deep(.vuecal__event-title) {
  font-size: 0.75rem;
  font-weight: 600;
  padding: 2px 4px;
}
.app-cal :deep(.vuecal__event-time) {
  font-size: 0.68rem;
  opacity: 0.75;
  padding: 0 4px;
}
.app-cal :deep(.vuecal__menu),
.app-cal :deep(.vuecal__cell) {
  color: inherit;
}
.app-cal :deep(.vuecal__view-btn--active) {
  border-bottom: 2px solid var(--primary);
}
</style>
