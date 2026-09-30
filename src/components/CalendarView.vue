<script setup lang="ts">
import { computed, ref } from 'vue'
import VueCal from 'vue-cal'
import 'vue-cal/dist/vuecal.css'
import deLocale from 'vue-cal/dist/i18n/de.es.js'
import enLocale from 'vue-cal/dist/i18n/en.es.js'
import { useSettingsStore } from '@/stores/settings'
import { useFormat } from '@/composables/useFormat'
import { mergeOverlappingEvents, buildDayCountEvents, type CalEvent } from '@/utils/calendarEvents'

const props = withDefaults(
  defineProps<{
    events: CalEvent[]
    clickable?: boolean
    height?: string
    /** summary mode: week = merged blocks, month = per-day task count (uniform cells) */
    summary?: boolean
    /** label for a merged block's distinct-task count (summary + week) */
    taskLabel?: (count: number) => string
  }>(),
  { clickable: false, height: '560px', summary: false, taskLabel: undefined },
)
const emit = defineEmits<{ select: [string] }>()

const settings = useSettingsStore()
const fmt = useFormat()
// vue-cal translates its own UI (view buttons, weekday/month names) from a locale object
const calLocale = computed(() => (settings.locale === 'de' ? deLocale : enLocale))
const startOnSunday = computed(() => fmt.weekStart.value === 'sunday')
const twelveHour = computed(() => fmt.twelveHour.value)

const currentView = ref('week')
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
  if (currentView.value === 'month') return toVc(buildDayCountEvents(props.events, labelFor.value))
  if (props.summary) return toVc(mergeOverlappingEvents(props.events, labelFor.value))
  return toVc(props.events)
})

function onEventClick(event: { taskId?: string }) {
  if (props.clickable && event?.taskId) emit('select', event.taskId)
}
</script>

<template>
  <VueCal
    class="app-cal"
    :class="{ clickable, summary }"
    :style="{ height }"
    active-view="week"
    :locale="calLocale"
    :disable-views="['years', 'year', 'day']"
    :events="vcEvents"
    events-on-month-view="short"
    :time-from="6 * 60"
    :time-to="22 * 60"
    :time-step="60"
    :time-cell-height="52"
    :min-event-width="0"
    :start-week-on-sunday="startOnSunday"
    :twelve-hour="twelveHour"
    @event-click="onEventClick"
    @view-change="onViewChange"
  />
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
