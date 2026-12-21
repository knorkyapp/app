<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useClientsStore } from '@/stores/clients'
import { useTasksStore } from '@/stores/tasks'
import { useDashboardStats } from '@/composables/useDashboardStats'
import { clientScope } from '@/utils/reportScope'
import { useWorkGoalChoice } from '@/composables/useWorkGoalChoice'
import { weeklyTargetMinutes } from '@/utils/workGoal'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import { refreshAfterTimeEdit } from '@/composables/refreshAfterTimeEdit'
import CalendarView from '@/components/CalendarView.vue'
import CalendarSummary from '@/components/calendar/CalendarSummary.vue'
import TaskDrawer from '@/components/TaskDrawer.vue'
import AddDayTimeModal from '@/components/AddDayTimeModal.vue'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const clients = useClientsStore()
const tasks = useTasksStore()

const scopeClientId = computed(() => {
  const q = route.query.client
  return typeof q === 'string' && q.length ? q : null
})

const { calendarEvents, daily, rangeSummary, monthMs, reload } = useDashboardStats(() =>
  clientScope(scopeClientId.value),
)

// as on the Dashboard: a block of several tasks and a month day say "N tasks"
const taskCountLabel = (n: number) =>
  n === 1 ? t('dashboard.taskCountOne') : t('dashboard.taskCount', { n })

// task info sidebar (reused)
const drawerTaskId = ref<string | null>(null)
const drawerTask = computed(() =>
  drawerTaskId.value ? (tasks.lookup.get(drawerTaskId.value) ?? null) : null,
)
function openTaskDrawer(taskId: string) {
  drawerTaskId.value = taskId
}

// time added afterwards: a click on a day opens the form for that day
const adding = ref<{ dayKey: string; startMinutes: number; durationMs?: number } | null>(null)
function openAddTime(dayKey: string, startMinutes: number, durationMs?: number) {
  adding.value = { dayKey, startMinutes, durationMs }
}
async function onTimeAdded() {
  adding.value = null
  await Promise.all([reload(), refreshAfterTimeEdit()])
}

const scopeClient = computed(() =>
  scopeClientId.value ? (clients.lookup.get(scopeClientId.value) ?? null) : null,
)

// the view and its first day in the address (?view=&date=), so Back returns
// to the week or month before and a reload keeps it
const queryText = (key: string) => {
  const q = route.query[key]
  return typeof q === 'string' && q.length ? q : undefined
}
const addressView = computed(() => queryText('view'))
const addressDate = computed(() => queryText('date'))
// what the calendar moved to itself; any other address (Back, Forward, a
// link) builds the calendar anew on it, as vue-cal, told a new view and day
// one after the other, would pass through a range in between
let ownMove = `${addressView.value}|${addressDate.value}`
const calendarKey = ref(0)
watch([addressView, addressDate], ([view, date]) => {
  const next = `${view}|${date}`
  if (next !== ownMove) calendarKey.value++
  ownMove = next
})
function onNavigate(view: string, date: string) {
  if (view === addressView.value && date === addressDate.value) return
  ownMove = `${view}|${date}`
  void router.push({ path: route.path, query: { ...route.query, view, date }, hash: route.hash })
}

// the week, day or month on screen, and what it adds up to
const shown = ref<{ view: string; from: Date; to: Date } | null>(null)
function onRange(view: string, from: Date, to: Date) {
  shown.value = { view, from, to }
}
const summary = computed(() =>
  shown.value
    ? rangeSummary({ fromMs: shown.value.from.getTime(), toMs: shown.value.to.getTime() })
    : null,
)
// Goals belong to a client, so only a calendar of one client has one: the
// goal the work-goal card follows, as a week's or the month's share.
const { activeGoal } = useWorkGoalChoice(
  () => scopeClient.value?.goals ?? [],
  () => monthMs.value,
)
const goalMs = computed(() => {
  const goal = activeGoal.value
  if (!goal || !shown.value) return null
  if (shown.value.view === 'week') return weeklyTargetMinutes(goal.minutes) * 60_000
  if (shown.value.view === 'month') return goal.minutes * 60_000
  return null
})

const crumbs = computed(() => {
  const base = scopeClient.value
    ? [
        { label: t('nav.clients'), to: '/clients', inTitleBar: true },
        { label: scopeClient.value.name, to: '/', inTitleBar: true },
        {
          label: t('nav.reports'),
          to: `/reports?client=${encodeURIComponent(scopeClient.value.id)}`,
        },
      ]
    : [{ label: t('nav.reports'), to: '/reports' }]
  return [...base, { label: t('nav.calendar') }]
})

useBreadcrumbs(crumbs)

clients.loadAll()
</script>

<template>
  <section class="cal-page stack">
    <header>
      <h1>
        {{ $t('nav.calendar')
        }}<span v-if="scopeClient" class="scope muted"> · {{ scopeClient.name }}</span>
      </h1>
    </header>
    <div class="card stack">
      <CalendarSummary
        v-if="summary && shown"
        :summary="summary"
        :view="shown.view"
        :goal-ms="goalMs"
      />
      <CalendarView
        :key="calendarKey"
        :events="calendarEvents"
        :clickable="true"
        :task-label="taskCountLabel"
        :addable="true"
        :daily-ms="daily"
        height="calc(100vh - 300px)"
        :shown-view="addressView"
        :shown-date="addressDate"
        @select="openTaskDrawer"
        @add-time="openAddTime"
        @range="onRange"
        @navigate="onNavigate"
      />
    </div>

    <AddDayTimeModal
      v-if="adding"
      :day-key="adding.dayKey"
      :start-minutes="adding.startMinutes"
      :duration-ms="adding.durationMs"
      :preset-client-id="scopeClientId"
      @added="onTimeAdded"
      @close="adding = null"
    />

    <TaskDrawer
      v-if="drawerTask"
      :task="drawerTask"
      @close="drawerTaskId = null"
      @time-changed="reload"
    />
  </section>
</template>

<style scoped>
.cal-page {
  max-width: 1100px;
  margin: 0 auto;
}
.cal-page header h1 {
  margin: 0;
}
.scope {
  font-weight: 400;
  font-size: 1rem;
}
</style>
