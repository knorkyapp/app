<script setup lang="ts">
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronLeft, ChevronRight } from '@lucide/vue'
import { APP_NAME } from '@/config/app'
import { formatClockHM } from '@/utils/duration'
import ShareBrand from './ShareBrand.vue'
import { stepMonth, useSharePage } from './useSharePage'

// What a client sees: who is being worked on for them now, the month's tasks
// and time, and, when the owner chose so, amounts and goals. Read-only, and
// built only from what the server's answer holds. Rows are keyed by place:
// two tasks or goals may well read the same, and nothing in a row has state.
const { t, locale } = useI18n()
const { state, view, load } = useSharePage()

watch(view, (v) => {
  document.title = v ? `${v.client} · ${APP_NAME}` : APP_NAME
})

const monthLabel = computed(() => {
  if (!view.value) return ''
  return new Intl.DateTimeFormat(locale.value, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${view.value.month}-01T00:00:00Z`))
})

function money(cents: number): string {
  return new Intl.NumberFormat(locale.value, {
    style: 'currency',
    currency: view.value?.currency ?? 'EUR',
  }).format(cents / 100)
}

const showsAmounts = computed(() => view.value?.amount_cents !== undefined)

function goalPercent(minutes: number): number {
  if (!view.value || minutes <= 0) return 0
  return Math.min(100, Math.round((view.value.tracked_ms / 60_000 / minutes) * 100))
}

function go(by: number): void {
  if (view.value) void load(stepMonth(view.value.month, by))
}
</script>

<template>
  <main class="share-page">
    <ShareBrand />
    <p v-if="state === 'loading'" class="muted">{{ $t('common.loading') }}</p>
    <div v-else-if="state === 'gone'" class="card notice" data-test="share-gone">
      <h1>{{ $t('share.goneTitle') }}</h1>
      <p class="muted">{{ $t('share.goneText') }}</p>
    </div>
    <div v-else-if="state === 'failed'" class="card notice" data-test="share-failed">
      <p>{{ $t('share.failed') }}</p>
      <button type="button" class="secondary" data-test="share-retry" @click="load()">
        {{ $t('share.retry') }}
      </button>
    </div>

    <template v-else-if="view">
      <h1 class="client" data-test="share-client">
        <span class="dot" :style="{ background: view.color }" />
        {{ view.client }}
      </h1>

      <section class="card" data-test="share-working">
        <h2>{{ $t('share.workingNow') }}</h2>
        <ul v-if="view.working_now.length" class="working">
          <li v-for="(item, i) in view.working_now" :key="i">
            <span class="live" />
            <span>{{ item.task }}</span>
            <span class="muted">{{ item.project }}</span>
          </li>
        </ul>
        <p v-else class="muted" data-test="share-idle">{{ $t('share.nothingNow') }}</p>
      </section>

      <section class="card">
        <div class="month-row">
          <button
            type="button"
            class="secondary step"
            data-test="share-previous"
            :aria-label="$t('share.previousMonth')"
            :title="$t('share.previousMonth')"
            :disabled="view.month <= view.first_month"
            @click="go(-1)"
          >
            <ChevronLeft :size="16" />
          </button>
          <h2 data-test="share-month">{{ monthLabel }}</h2>
          <button
            type="button"
            class="secondary step"
            data-test="share-next"
            :aria-label="$t('share.nextMonth')"
            :title="$t('share.nextMonth')"
            :disabled="view.month >= view.last_month"
            @click="go(1)"
          >
            <ChevronRight :size="16" />
          </button>
        </div>

        <p v-if="!view.tasks.length" class="muted" data-test="share-empty">
          {{ $t('share.noWork') }}
        </p>
        <table v-else class="tasks">
          <thead>
            <tr>
              <th>{{ $t('report.task') }}</th>
              <th class="num">{{ $t('report.worked') }}</th>
              <th v-if="showsAmounts" class="num">{{ $t('report.amount') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, i) in view.tasks" :key="i" data-test="share-row">
              <td>
                {{ row.task }}
                <span class="muted detail">
                  <template v-if="row.identifier">{{ row.identifier }} · </template>
                  {{ row.project }}
                </span>
              </td>
              <td class="num">{{ formatClockHM(row.tracked_ms) }}</td>
              <td v-if="showsAmounts" class="num">{{ money(row.amount_cents ?? 0) }}</td>
            </tr>
          </tbody>
          <tfoot>
            <tr>
              <th>{{ $t('report.total') }}</th>
              <th class="num" data-test="share-total">{{ formatClockHM(view.tracked_ms) }}</th>
              <th v-if="showsAmounts" class="num" data-test="share-amount">
                {{ money(view.amount_cents ?? 0) }}
              </th>
            </tr>
          </tfoot>
        </table>

        <div v-for="(goal, i) in view.goals ?? []" :key="i" class="goal" data-test="share-goal">
          <div class="goal-text">
            <span>{{ goal.label || $t('share.goal') }}</span>
            <span class="muted">
              {{ formatClockHM(view.tracked_ms) }} / {{ formatClockHM(goal.minutes * 60_000) }}
            </span>
          </div>
          <div
            class="bar"
            role="progressbar"
            :aria-valuenow="goalPercent(goal.minutes)"
            aria-valuemin="0"
            aria-valuemax="100"
            :aria-label="goal.label || t('share.goal')"
          >
            <span :style="{ width: `${goalPercent(goal.minutes)}%` }" />
          </div>
        </div>
      </section>

      <p class="muted foot">{{ $t('share.footer', { app: APP_NAME }) }}</p>
    </template>
  </main>
</template>

<style scoped>
.share-page {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  max-width: 760px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4);
}
h1 {
  margin: 0;
  font-size: 1.4rem;
}
h2 {
  margin: 0;
  font-size: 1rem;
}
.client {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  overflow-wrap: anywhere;
}
.dot {
  flex: none;
  width: 14px;
  height: 14px;
  border-radius: 50%;
}
.card {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.card p {
  margin: 0;
}
.notice {
  align-items: flex-start;
}
.working {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.working li {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  overflow-wrap: anywhere;
}
.live {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--success);
}
.month-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}
.step {
  display: inline-flex;
  padding: var(--space-1) var(--space-2);
}
.tasks {
  width: 100%;
  border-collapse: collapse;
}
.tasks th,
.tasks td {
  padding: var(--space-2) var(--space-1);
  border-bottom: 1px solid var(--border);
  text-align: left;
  overflow-wrap: anywhere;
}
.tasks thead th {
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--text-muted);
}
.tasks tfoot th {
  border-bottom: none;
  font-weight: 700;
}
.tasks .num {
  padding-left: var(--space-3);
  text-align: right;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
.detail {
  display: block;
  font-size: 0.8rem;
}
.goal-text {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: var(--space-1);
}
.bar {
  height: 8px;
  overflow: hidden;
  border-radius: 4px;
  background: var(--surface-hover);
}
.bar span {
  display: block;
  height: 100%;
  background: var(--primary);
}
.foot {
  margin: 0;
  font-size: 0.8rem;
  text-align: center;
}
</style>
