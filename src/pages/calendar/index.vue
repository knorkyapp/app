<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { useClientsStore } from '@/stores/clients'
import { useTasksStore } from '@/stores/tasks'
import { useDashboardStats } from '@/composables/useDashboardStats'
import { useBreadcrumbs } from '@/composables/useBreadcrumbs'
import { refreshAfterTimeEdit } from '@/composables/refreshAfterTimeEdit'
import CalendarView from '@/components/CalendarView.vue'
import TaskDrawer from '@/components/TaskDrawer.vue'
import AddDayTimeModal from '@/components/AddDayTimeModal.vue'

const route = useRoute()
const { t } = useI18n()
const clients = useClientsStore()
const tasks = useTasksStore()

const scopeClientId = computed(() => {
  const q = route.query.client
  return typeof q === 'string' && q.length ? q : null
})

const { calendarEvents, daily, reload } = useDashboardStats(() => scopeClientId.value)

// same summary behaviour as the Dashboard calendar: week = merged blocks (parallel
// work → one "N tasks" block), month = per-day task count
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

const crumbs = computed(() => {
  const base = scopeClient.value
    ? [
        { label: t('nav.clients'), to: '/clients', inTitleBar: true },
        { label: scopeClient.value.name, to: '/', inTitleBar: true },
        { label: t('nav.dashboard'), to: '/client' },
      ]
    : [{ label: t('nav.dashboard'), to: '/dashboard' }]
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
    <div class="card">
      <CalendarView
        :events="calendarEvents"
        :day-totals="daily"
        :clickable="true"
        :summary="true"
        :task-label="taskCountLabel"
        :addable="true"
        height="calc(100vh - 220px)"
        @select="openTaskDrawer"
        @add-time="openAddTime"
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
