<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronLeft, ChevronRight } from '@lucide/vue'
import { formatClockHM } from '@/utils/duration'
import { issuesOf, stepMonth, type ShareReport } from './useSharePage'
import BaseButton from '@/components/ui/BaseButton.vue'

// The month on the share page: its tasks and time when the link shows the
// month, its goals when the link shows goals, and the way to other months.
// Rows are keyed by place: two tasks or goals may well read the same, and
// nothing in a row has state. A task's linked issues are links to the ticket,
// each opening in a new tab.
const props = defineProps<{ report: ShareReport }>()
const emit = defineEmits<{ go: [month: string] }>()
const { t, locale } = useI18n()

const monthLabel = computed(() =>
  new Intl.DateTimeFormat(locale.value, {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${props.report.month}-01T00:00:00Z`)),
)

function money(cents: number): string {
  return new Intl.NumberFormat(locale.value, {
    style: 'currency',
    currency: props.report.currency ?? 'EUR',
  }).format(cents / 100)
}

const showsAmounts = computed(() => props.report.amount_cents !== undefined)

function goalPercent(minutes: number): number {
  if (minutes <= 0) return 0
  return Math.min(100, Math.round((props.report.tracked_ms / 60_000 / minutes) * 100))
}

function go(by: number): void {
  emit('go', stepMonth(props.report.month, by))
}
</script>

<template>
  <section class="card report">
    <div class="month-row">
      <BaseButton
        class="step"
        data-test="share-previous"
        :aria-label="$t('share.previousMonth')"
        :title="$t('share.previousMonth')"
        :disabled="report.month <= report.first_month"
        @click="go(-1)"
      >
        <ChevronLeft :size="16" />
      </BaseButton>
      <h2 data-test="share-month">{{ monthLabel }}</h2>
      <BaseButton
        class="step"
        data-test="share-next"
        :aria-label="$t('share.nextMonth')"
        :title="$t('share.nextMonth')"
        :disabled="report.month >= report.last_month"
        @click="go(1)"
      >
        <ChevronRight :size="16" />
      </BaseButton>
    </div>

    <template v-if="report.tasks">
      <p v-if="!report.tasks.length" class="muted" data-test="share-empty">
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
          <tr v-for="(row, i) in report.tasks" :key="i" data-test="share-row">
            <td>
              {{ row.task }}
              <span class="muted detail">
                <template v-for="(issue, j) in issuesOf(row)" :key="j">
                  <a
                    v-if="issue.url"
                    class="issue"
                    :href="issue.url"
                    target="_blank"
                    rel="noopener noreferrer"
                    data-test="share-issue"
                    :aria-label="$t('share.issueLink', { id: issue.identifier })"
                    :title="$t('share.issueLink', { id: issue.identifier })"
                    >{{ issue.identifier }}</a><span v-else data-test="share-issue">{{
                    issue.identifier
                  }}</span>
                  ·
                </template>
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
            <th class="num" data-test="share-total">{{ formatClockHM(report.tracked_ms) }}</th>
            <th v-if="showsAmounts" class="num" data-test="share-amount">
              {{ money(report.amount_cents ?? 0) }}
            </th>
          </tr>
        </tfoot>
      </table>
    </template>

    <div v-for="(goal, i) in report.goals ?? []" :key="i" class="goal" data-test="share-goal">
      <div class="goal-text">
        <span>{{ goal.label || $t('share.goal') }}</span>
        <span class="muted">
          {{ formatClockHM(report.tracked_ms) }} / {{ formatClockHM(goal.minutes * 60_000) }}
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
    <p
      v-if="report.goals && !report.goals.length && !report.tasks"
      class="muted"
      data-test="share-no-goals"
    >
      {{ $t('share.noGoals') }}
    </p>
  </section>
</template>

<style scoped>
.report {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.report p {
  margin: 0;
}
h2 {
  margin: 0;
  font-size: 1rem;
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
.issue {
  color: inherit;
  text-decoration: underline;
  text-underline-offset: 2px;
}
.issue:hover {
  color: var(--text);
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
</style>
