<script setup lang="ts">
import { computed, ref } from 'vue'
import VueCal from 'vue-cal'
import 'vue-cal/dist/vuecal.css'
import { useSettingsStore } from '@/stores/settings'
import { useFormat } from '@/composables/useFormat'
import { useIsPhone } from '@/composables/useIsPhone'
import { DEFAULT_HOURS, visibleHours } from '@/utils/calendarHours'
import {
  groupIntoBlocks,
  buildDayCountEvents,
  type BlockTask,
  type CalBlock,
  type CalEvent,
} from '@/utils/calendarEvents'
import CalendarBlock from '@/components/calendar/CalendarBlock.vue'
import CalendarBlockTasks from '@/components/calendar/CalendarBlockTasks.vue'
import { localDateKey } from '@/utils/contributions'
import { DEFAULT_START_MINUTES } from '@/utils/manualEntry'

const props = withDefaults(
  defineProps<{
    events: CalEvent[]
    clickable?: boolean
    height?: string
    /** label for a block's or a month day's count of tasks ("3 tasks") */
    taskLabel?: (count: number) => string
    /** a click on a day asks to add time there (`addTime`) */
    addable?: boolean
    /** time worked per local day ("YYYY-MM-DD"), shown under the week's day names */
    dailyMs?: Map<string, number>
    /** the view to show ('day', 'week', 'month'); unset: the first one for the screen */
    shownView?: string
    /** a day ("YYYY-MM-DD") of the range to show; unset: today */
    shownDate?: string
  }>(),
  {
    clickable: false,
    height: '560px',
    taskLabel: undefined,
    addable: false,
    dailyMs: undefined,
    shownView: undefined,
    shownDate: undefined,
  },
)
const emit = defineEmits<{
  select: [string]
  /** `durationMs` when a span was dragged out, not when a point was clicked */
  addTime: [dayKey: string, startMinutes: number, durationMs?: number]
  /** the view and the days it shows, `to` exclusive, on every change */
  range: [view: string, from: Date, to: Date]
  /** the user moved to another view or range: its first day ("YYYY-MM-DD") */
  navigate: [view: string, date: string]
}>()

const settings = useSettingsStore()
const fmt = useFormat()
// vue-cal translates its own UI (view buttons, weekday/month names) from its
// own locale files. Given by code, not as the texts themselves: vue-cal also
// writes the locale into its `lang` attribute, where an object would be invalid.
const calLocale = computed(() => settings.locale)
const startOnSunday = computed(() => fmt.weekStart.value === 'sunday')
const twelveHour = computed(() => fmt.twelveHour.value)

// A phone has no room for seven day columns ("4 Aufgab"): it opens on one day,
// with the week and month a tap away. The month's day boxes show only the
// count there ("2", not "2 Au…").
const isPhone = useIsPhone()
const firstView = isPhone.value ? 'day' : 'week'
const disabledViews = isPhone.value ? ['years', 'year'] : ['years', 'year', 'day']

const currentView = ref(firstView)

const labelFor = computed(() => props.taskLabel ?? ((n: number) => String(n)))

// One hour is HOUR_PX high and no block is drawn lower than MIN_BLOCK_PX, so
// the shortest block covers MIN_BLOCK_MS of the day. Grouping uses the same
// figure: whatever starts inside a drawn block joins it rather than being
// drawn over it. A block lower than TWO_LINES_PX puts name and time on one line.
const HOUR_PX = 52
const MIN_BLOCK_PX = 20
const TWO_LINES_PX = 36
/** The name and time of a block of several tasks take this much; its list the rest. */
const HEAD_PX = 34
const LIST_LINE_PX = 14
const MIN_BLOCK_MS = Math.ceil(((MIN_BLOCK_PX + 2) / HOUR_PX) * 60) * 60_000
/** A task carrying on after a pause this short stays one block. */
const GAP_MS = 10 * 60_000

const blocks = computed(() =>
  groupIntoBlocks(props.events, labelFor.value, { minMs: MIN_BLOCK_MS, gapMs: GAP_MS }),
)

const heightPx = (e: CalEvent) => ((e.end.getTime() - e.start.getTime()) / 3_600_000) * HOUR_PX

// vue-cal takes Date start/end and keeps the other fields on the event, so a
// click hands the block back. Month view: one "N tasks" box per day; week
// and day view: the blocks.
const vcEvents = computed(() => {
  if (currentView.value === 'month') {
    const label = isPhone.value ? (n: number) => String(n) : labelFor.value
    return buildDayCountEvents(props.events, label)
  }
  return blocks.value.map((b) => {
    const px = heightPx(b)
    return {
      ...b,
      short: px < TWO_LINES_PX,
      room: Math.max(0, Math.floor((px - HEAD_PX) / LIST_LINE_PX)),
    }
  })
})

// a block of several tasks opens their list, a click there opens the task
const openBlock = ref<{ block: CalBlock; anchor: DOMRect } | null>(null)
function onEventClick(event: Partial<CalBlock>, domEvent?: Event) {
  const tasks: BlockTask[] = event?.tasks ?? []
  if (props.clickable && event?.taskId) emit('select', event.taskId)
  else if (props.clickable && tasks.length > 1 && event.start && event.end) {
    const el = (domEvent?.target as Element | null)?.closest?.('.vuecal__event')
    if (el) openBlock.value = { block: event as CalBlock, anchor: el.getBoundingClientRect() }
  }
  // a month day's "N tasks" box fills most of the day: clicking it is clicking the day
  else if (props.addable && currentView.value === 'month' && event?.start)
    emit('addTime', localDateKey(event.start), DEFAULT_START_MINUTES)
}
function onBlockTask(taskId: string) {
  openBlock.value = null
  emit('select', taskId)
}

// The day's clock shows the same hours every week; only work before or after
// them stretches the shown week's clock to an hour beyond it.
const shownRange = ref<{ from: Date; to: Date } | null>(null)
const hours = computed(() =>
  shownRange.value
    ? visibleHours(props.events, shownRange.value.from, shownRange.value.to)
    : DEFAULT_HOURS,
)
// no day asked for: today's range (vue-cal reads an empty one as an invalid date)
const today = localDateKey(new Date())
type ViewChange = { view?: string; startDate?: Date; endDate?: Date }
// a move after the first range (vue-cal's `ready`) is the user's, or Back's
function onNavigate(e: ViewChange) {
  onViewChange(e)
  if (e?.startDate) emit('navigate', currentView.value, localDateKey(e.startDate))
}
function onViewChange(e: ViewChange) {
  if (e?.view) currentView.value = e.view
  openBlock.value = null
  if (!e?.startDate || !e?.endDate) return
  shownRange.value = { from: e.startDate, to: e.endDate }
  // vue-cal's end is the last day's 23:59; the day after it starts the next range
  const to = new Date(e.endDate)
  to.setHours(0, 0, 0, 0)
  to.setDate(to.getDate() + 1)
  emit('range', currentView.value, e.startDate, to)
}

const headingName = (heading: { label: string; date?: Date }, view: string) =>
  view === 'week' && heading.date ? `${heading.label} ${heading.date.getDate()}` : heading.label
const dayTotal = (date: Date) => {
  const ms = props.dailyMs?.get(localDateKey(date)) ?? 0
  return ms > 0 ? fmt.duration(ms) : ''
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
    :class="{ clickable, addable }"
    :style="{ height }"
    :active-view="shownView || firstView"
    :selected-date="shownDate || today"
    :locale="calLocale"
    :disable-views="disabledViews"
    :events="vcEvents"
    events-on-month-view="short"
    :time-from="hours.from * 60"
    :time-to="hours.to * 60"
    :time-step="60"
    :time-cell-height="HOUR_PX"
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
    @view-change="onNavigate"
    @ready="onViewChange"
  >
    <!-- a month's headings are weekdays, not days: no date, no total -->
    <template #weekday-heading="{ heading, view }">
      <span class="day-head">
        <span class="day-name">{{ headingName(heading, view.id) }}</span>
        <span
          v-if="dailyMs && view.id === 'week' && heading.date"
          class="day-total"
          data-test="day-total"
          >{{ dayTotal(heading.date) }}</span
        >
      </span>
    </template>
    <template #event="{ event, view }">
      <CalendarBlock
        :title="event.title"
        :start="event.start"
        :end="event.end"
        :tasks="event.tasks"
        :color="event.color"
        :short="event.short"
        :room="event.room"
        :bare="view === 'month'"
      />
    </template>
  </VueCal>
  <CalendarBlockTasks
    v-if="openBlock"
    :tasks="openBlock.block.tasks"
    :start="openBlock.block.start"
    :end="openBlock.block.end"
    :anchor="openBlock.anchor"
    @select="onBlockTask"
    @close="openBlock = null"
  />
</template>

<style scoped>
.app-cal {
  font: inherit;
}
/* the week's day names, each with the time worked that day below it */
.app-cal :deep(.vuecal__heading) {
  height: auto;
  min-height: 2.8em;
}
.day-head {
  display: flex;
  flex-direction: column;
  align-items: center;
  min-width: 0;
  max-width: 100%;
}
.day-name,
.day-total {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.day-total {
  min-height: 1.2em;
  font-size: 0.75rem;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}
/* the hours down the side: vue-cal's own grey is too faint to read (2.8:1) */
.app-cal :deep(.vuecal__time-cell-label) {
  color: var(--text-muted);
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
  width: auto;
}
.app-cal :deep(.vuecal__event) {
  padding: 0;
  background: var(--primary-soft);
  color: var(--text);
  border: 1px solid color-mix(in srgb, var(--primary) 40%, transparent);
  border-radius: 4px;
  /* a short entry still gets a line of text (grouping keeps this much free
     below it, see MIN_BLOCK_PX) instead of a hairline */
  min-height: 20px;
  overflow: hidden;
}
.app-cal :deep(.vuecal__event:hover) {
  border-color: var(--primary);
}
.app-cal.clickable :deep(.vuecal__event) {
  cursor: pointer;
}
.app-cal.addable :deep(.vuecal__cell) {
  cursor: copy;
}
.app-cal :deep(.vuecal__menu),
.app-cal :deep(.vuecal__cell) {
  color: inherit;
}
.app-cal :deep(.vuecal__view-btn--active) {
  border-bottom: 2px solid var(--primary);
}
</style>
