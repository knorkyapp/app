<script setup lang="ts">
import { computed } from 'vue'
import { useFormat } from '@/composables/useFormat'
import { useSettingsStore } from '@/stores/settings'
import type { SheetRow } from '@/utils/timesheet'
import { formatDuration } from '@/utils/duration'

// One client's month as paper: the page shows it, and printing prints only it.
const props = defineProps<{ title: string; clientName: string; rows: SheetRow[] }>()
const fmt = useFormat()
const settings = useSettingsStore()

const MINUTE = 60_000

const dayFormat = computed(
  () =>
    new Intl.DateTimeFormat(settings.locale, {
      weekday: 'short',
      day: '2-digit',
      month: '2-digit',
    }),
)
function dayLabel(row: SheetRow): string {
  return dayFormat.value.format(new Date(`${row.date}T12:00:00`))
}
/** A clock time minutes after the row's midnight, in the user's clock format. */
function clock(row: SheetRow, minutes: number): string {
  return fmt.time(
    new Date(new Date(`${row.date}T00:00:00`).getTime() + minutes * MINUTE).toISOString(),
  )
}
function hours(minutes: number): string {
  return formatDuration(minutes * MINUTE, { style: 'decimal', locale: fmt.numberLocale.value })
}
const totalMinutes = computed(() => props.rows.reduce((sum, row) => sum + row.workedMin, 0))
</script>

<template>
  <article class="timesheet" :aria-label="title" data-test="timesheet-paper">
    <h2 class="timesheet__title">{{ title }}</h2>
    <p class="timesheet__meta">
      <span>{{ $t('timesheet.name') }}</span>
      <span
        >{{ $t('timesheet.client') }} <strong>{{ clientName }}</strong></span
      >
    </p>
    <table class="timesheet__table">
      <thead>
        <tr>
          <th scope="col">{{ $t('timesheet.day') }}</th>
          <th scope="col">{{ $t('timesheet.start') }}</th>
          <th scope="col">{{ $t('timesheet.end') }}</th>
          <th scope="col">{{ $t('timesheet.break') }}</th>
          <th scope="col" class="num">{{ $t('timesheet.hours') }}</th>
          <th scope="col" class="timesheet__tasks">{{ $t('timesheet.tasks') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr
          v-for="row in rows"
          :key="row.date"
          :class="{ timesheet__weekend: row.weekend }"
          data-test="timesheet-row"
        >
          <th scope="row">{{ dayLabel(row) }}</th>
          <template v-if="row.startMin !== null">
            <td>{{ clock(row, row.startMin) }}</td>
            <td>{{ clock(row, row.endMin!) }}</td>
            <td>{{ row.breakMin ? fmt.duration(row.breakMin * MINUTE) : '' }}</td>
            <td class="num">{{ hours(row.workedMin) }}</td>
            <td class="timesheet__tasks">{{ row.tasks.join(', ') }}</td>
          </template>
          <template v-else>
            <td></td>
            <td></td>
            <td></td>
            <td></td>
            <td></td>
          </template>
        </tr>
      </tbody>
      <tfoot>
        <tr>
          <th colspan="4" scope="row" class="num">{{ $t('timesheet.total') }}</th>
          <td class="num total" data-test="timesheet-total">{{ hours(totalMinutes) }}</td>
          <td></td>
        </tr>
      </tfoot>
    </table>
    <p class="timesheet__sign">
      <span>{{ $t('timesheet.signature') }}</span>
      <span>{{ $t('timesheet.signatureClient') }}</span>
    </p>
  </article>
</template>

<style scoped>
/* Paper: black on white in every theme, so screen and print look the same. */
.timesheet {
  padding: var(--space-5, 20px);
  color: #000;
  background: #fff;
  font-family: Arial, Helvetica, sans-serif;
  font-size: 11px;
  border-radius: var(--radius-sm);
}
.timesheet__title {
  margin: 0 0 6px;
  font-size: 17px;
  color: #000;
}
.timesheet__meta,
.timesheet__sign {
  display: flex;
  gap: 24px;
  margin: 0 0 8px;
}
.timesheet__meta span,
.timesheet__sign span {
  flex: 1;
  padding-bottom: 2px;
  border-bottom: 1px solid #000;
}
.timesheet__sign {
  margin-top: 30px;
}
.timesheet__sign span {
  padding-top: 18px;
  font-size: 10px;
  border-bottom: none;
  border-top: 1px solid #000;
}
.timesheet__table {
  width: 100%;
  border-collapse: collapse;
}
.timesheet__table th,
.timesheet__table td {
  height: 16px;
  padding: 1px 5px;
  border: 1px solid #555;
  text-align: left;
  font-weight: normal;
  white-space: nowrap;
}
.timesheet__table thead th {
  font-weight: bold;
  background: #e3ecf7;
}
.timesheet__table .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.timesheet__table .total {
  font-weight: bold;
}
.timesheet__table .timesheet__tasks {
  width: 50%;
  white-space: normal;
}
.timesheet__weekend th,
.timesheet__weekend td {
  background: #ededed;
}
@media print {
  .timesheet {
    padding: 0;
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  .timesheet__table th,
  .timesheet__table td {
    height: 20px;
  }
}
</style>
