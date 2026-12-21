<script setup lang="ts">
import { useAddressValue } from '@/composables/useAddressValue'
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { TabsContent, TabsList, TabsRoot, TabsTrigger } from 'reka-ui'
import { useI18n } from 'vue-i18n'
import { useClientsStore } from '@/stores/clients'
import { useTasksStore } from '@/stores/tasks'
import { useDashboardStats } from '@/composables/useDashboardStats'
import type { ReportScope, ScopeBox } from '@/utils/reportScope'
import { presetRange, routeQueryFrom } from '@/composables/useReportQuery'
import ReportScopeBoxes from '@/components/reports/ReportScopeBoxes.vue'
import StatsBar from '@/components/StatsBar.vue'
import WorkGoalCard from '@/components/WorkGoalCard.vue'
import ContributionGraph from '@/components/ContributionGraph.vue'
import CalendarView from '@/components/CalendarView.vue'
import ActivityBreakdown from '@/components/ActivityBreakdown.vue'
import AgentWorkCard from '@/components/reports/AgentWorkCard.vue'
import DayTasksModal from '@/components/DayTasksModal.vue'
import TaskDrawer from '@/components/TaskDrawer.vue'
import AddDayTimeModal from '@/components/AddDayTimeModal.vue'
import { refreshAfterTimeEdit } from '@/composables/refreshAfterTimeEdit'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import type { DayNode } from '@/utils/activityTree'
import ReportsSkeleton from '@/components/reports/ReportsSkeleton.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// What to add up: a workspace, client and/or project, or everything.
const props = defineProps<{ scope: ReportScope }>()
const emit = defineEmits<{ pick: [box: ScopeBox, id: string] }>()
const clientId = computed(() => props.scope.clientId)

const { t } = useI18n()
const router = useRouter()
const clients = useClientsStore()
const tasks = useTasksStore()
const client = computed(() =>
  clientId.value ? (clients.lookup.get(clientId.value) ?? null) : null,
)
// a goal belongs to the whole client: next to one project's numbers it would
// not add up, so it shows only while all of the client's projects are shown
const showGoal = computed(() => !props.scope.projectId && (client.value?.goals.length ?? 0) > 0)

const { stats, daily, tasksForDay, calendarEvents, weekMs, monthMs, loaded, reload } =
  useDashboardStats(() => props.scope)
// The page shows once its figures and the coding agents' are read, all at
// once; a skeleton holds its place until then.
const agentsRead = ref(false)
const ready = computed(() => loaded.value && agentsRead.value)

// Activity view switch: contribution graph (default) or calendar
// in the address (?activity=), so Back returns to the view before
const activityView = useAddressValue('activity', {
  fallback: 'graph',
  allowed: ['graph', 'calendar'],
})
// summary-calendar label for a block's distinct-task count
const taskCountLabel = (n: number) =>
  n === 1 ? t('dashboard.taskCountOne') : t('dashboard.taskCount', { n })

function goFullCalendar() {
  router.push({
    path: '/calendar',
    query: clientId.value ? { client: clientId.value } : {},
  })
}

// time added afterwards: a click on a day in the calendar opens the form for it
const adding = ref<{ dayKey: string; startMinutes: number; durationMs?: number } | null>(null)
function openAddTime(dayKey: string, startMinutes: number, durationMs?: number) {
  adding.value = { dayKey, startMinutes, durationMs }
}
async function onTimeAdded() {
  adding.value = null
  await Promise.all([reload(), refreshAfterTimeEdit()])
}

// day → tasks modal
const openDay = ref<DayNode | null>(null)
const dayRows = computed(() => (openDay.value ? tasksForDay(openDay.value.date) : []))

// task info drawer (reused from the Tasks page)
const drawerTaskId = ref<string | null>(null)
const drawerTask = computed(() =>
  drawerTaskId.value ? (tasks.lookup.get(drawerTaskId.value) ?? null) : null,
)
function openTaskDrawer(taskId: string) {
  drawerTaskId.value = taskId
  openDay.value = null // close the day modal when the drawer takes over
}

// the detailed report on this month, filtered to the same choice
function openDetailed() {
  const { workspaceId, clientId: cid, projectId } = props.scope
  const query = {
    ...presetRange('thisMonth', new Date()),
    workspaceIds: workspaceId ? [workspaceId] : undefined,
    clientIds: cid ? [cid] : undefined,
    projectIds: projectId ? [projectId] : undefined,
  }
  router.push({ path: '/reports/detailed', query: routeQueryFrom(query, ['client'], 'overview') })
}

// navigate to the month report, carrying the current client scope. That page
// links on to /report for anything the fixed monthly view cannot express.
function goMonthReport(monthKey: string) {
  router.push({
    path: `/reports/${monthKey}`,
    query: clientId.value ? { client: clientId.value } : {},
  })
}

const crumbs = computed(() =>
  client.value
    ? [
        { label: t('nav.clients'), to: '/clients', inTitleBar: true },
        { label: client.value.name, to: '/', inTitleBar: true },
        { label: t('nav.reports') },
      ]
    : [{ label: t('nav.reports') }],
)

useBreadcrumbs(crumbs)

// ensure the client name resolves even on a cold load
clients.loadAll()
</script>

<template>
  <section class="page stack">
    <ReportsSkeleton v-if="!ready" />
    <!-- rendered hidden while loading, so the agents' card reads its rows too -->
    <div v-show="ready" class="stack" data-test="overview-body">
      <header class="ov-head">
        <h1>{{ $t('nav.reports') }}</h1>
        <StatsBar :stats="stats" />
      </header>
      <ReportScopeBoxes :scope="scope" @pick="(box, id) => emit('pick', box, id)" />

      <WorkGoalCard
        v-if="client && showGoal"
        data-test="work-goal-card"
        :goals="client.goals"
        :week-ms="weekMs"
        :month-ms="monthMs"
        :daily="daily"
      />

      <TabsRoot v-model="activityView" class="card stack">
        <div class="activity-head">
          <h2 class="activity-title">{{ $t('dashboard.activity') }}</h2>
          <TabsList class="view-switch" :aria-label="$t('dashboard.activity')">
            <TabsTrigger value="graph" class="seg" data-test="view-graph">
              {{ $t('dashboard.viewGraph') }}
            </TabsTrigger>
            <TabsTrigger value="calendar" class="seg" data-test="view-calendar">
              {{ $t('dashboard.viewCalendar') }}
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="graph">
          <ContributionGraph :daily="daily" />
        </TabsContent>
        <TabsContent value="calendar" class="stack">
          <CalendarView
            :events="calendarEvents"
            :clickable="false"
            :task-label="taskCountLabel"
            :addable="true"
            :daily-ms="daily"
            @add-time="openAddTime"
          />
          <BaseButton
            variant="plain"
            class="text-link full-cal-link"
            data-test="open-full-calendar"
            @click="goFullCalendar"
          >
            {{ $t('dashboard.fullCalendar') }}
          </BaseButton>
        </TabsContent>
      </TabsRoot>

      <!-- coding agents' time and tokens: beside the person's figures, never in them -->
      <AgentWorkCard :scope="scope" @ready="agentsRead = true" />

      <div class="card stack">
        <div class="activity-head">
          <h2 class="activity-title">{{ $t('dashboard.breakdown') }}</h2>
          <BaseButton
            variant="plain"
            class="text-link"
            data-test="open-detailed"
            @click="openDetailed"
          >
            {{ $t('reports.detailed') }}
          </BaseButton>
        </div>
        <ActivityBreakdown
          :daily="daily"
          :on-day-click="(day) => (openDay = day)"
          :on-month-report="goMonthReport"
        />
      </div>
    </div>

    <DayTasksModal
      v-if="openDay"
      :day="openDay"
      :rows="dayRows"
      @select="openTaskDrawer"
      @close="openDay = null"
    />
    <TaskDrawer
      v-if="drawerTask"
      :task="drawerTask"
      @close="drawerTaskId = null"
      @time-changed="reload"
    />
    <AddDayTimeModal
      v-if="adding"
      :day-key="adding.dayKey"
      :start-minutes="adding.startMinutes"
      :duration-ms="adding.durationMs"
      :preset-client-id="clientId"
      @added="onTimeAdded"
      @close="adding = null"
    />
  </section>
</template>

<style scoped>
/* Title block, same shape as the Tasks page scope bar: the name, and under it
   the one number that qualifies it. No card — it is the page's top element. */
.ov-head {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}
.ov-head h1 {
  margin: 0;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.activity-title {
  font-size: 1rem;
}
.activity-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}
.view-switch {
  display: inline-flex;
  border: 1px solid var(--border);
  border-radius: 999px;
  padding: 2px;
  gap: 2px;
}
.seg {
  padding: var(--space-1) var(--space-3);
  border: none;
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 0.82rem;
  cursor: pointer;
}
.seg:hover {
  color: var(--text);
}
.seg[data-state='active'] {
  background: var(--primary-soft);
  color: var(--primary);
  font-weight: 600;
}
.full-cal-link {
  align-self: flex-end;
}
/* a way on to another page: a link, not a main action */
.text-link {
  padding: var(--space-1) var(--space-2);
  border: none;
  background: transparent;
  color: var(--primary);
  font: inherit;
  font-size: 0.82rem;
  cursor: pointer;
}
.text-link:hover {
  text-decoration: underline;
}
</style>
