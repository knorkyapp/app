<script setup lang="ts">
import { FileText, Repeat, Sheet } from '@lucide/vue'
import CopyButton from '@/components/CopyButton.vue'
import MonthReportTaskCell from './MonthReportTaskCell.vue'
import { useFormat } from '@/composables/useFormat'
import type { ClientReport } from '@/utils/monthReport'
import BaseButton from '@/components/ui/BaseButton.vue'

// One client's card in the month report: its tasks with time worked and the
// amount earned, and the total. The page owns the time format (`formatWorked`,
// cycled from the column head) so every card shows the same one.
defineProps<{
  report: ClientReport
  showProjects: boolean
  canInvoice: boolean
  formatWorked: (ms: number) => string
}>()
const emit = defineEmits<{
  invoice: []
  timesheet: []
  openTask: [taskId: string]
  cycleFormat: []
}>()
const fmt = useFormat()
</script>

<template>
  <div class="card stack" data-test="report-table">
    <div class="cust-row">
      <h2 class="cust">
        <span class="dot" :style="{ background: report.clientColor }" />
        {{ report.clientName }}
      </h2>
      <div class="card-actions">
        <BaseButton
          variant="secondary"
          class="invoice-btn"
          :title="$t('timesheet.buttonTitle', { client: report.clientName })"
          data-test="open-timesheet"
          @click="emit('timesheet')"
        >
          <Sheet :size="15" />
          {{ $t('timesheet.button') }}
        </BaseButton>
        <BaseButton
          v-if="canInvoice"
          variant="secondary"
          class="invoice-btn"
          data-test="create-invoice"
          @click="emit('invoice')"
        >
          <FileText :size="15" />
          {{ $t('invoice.createInvoice') }}
        </BaseButton>
      </div>
    </div>
    <table class="report">
      <thead>
        <tr>
          <th class="pos">#</th>
          <th class="task">{{ $t('report.task') }}</th>
          <th class="num">
            <BaseButton
              variant="plain"
              class="col-toggle"
              :title="$t('report.cycleFormat')"
              data-test="worked-header"
              @click="emit('cycleFormat')"
            >
              {{ $t('report.worked') }}
              <Repeat class="toggle-icon" :size="12" />
            </BaseButton>
          </th>
          <th class="num">{{ $t('report.amount') }}</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(row, i) in report.tasks" :key="row.taskId" data-test="report-row">
          <td class="pos" data-test="report-pos">{{ i + 1 }}</td>
          <td class="task">
            <MonthReportTaskCell
              :row="row"
              :show-project="showProjects"
              @open="emit('openTask', $event)"
            />
          </td>
          <td class="num">
            <span class="worked-cell">
              <span class="worked-value" data-test="worked-value">{{ formatWorked(row.ms) }}</span>
              <CopyButton :text="formatWorked(row.ms)" :label="$t('report.copyWorked')" />
            </span>
          </td>
          <td class="num money" data-test="report-row-amount">
            <span class="amount-cell">
              <span data-test="amount-value">{{
                fmt.money(row.earnedCents, report.currency)
              }}</span>
              <CopyButton
                :text="fmt.money(row.earnedCents, report.currency)"
                :label="$t('report.copyAmount')"
              />
            </span>
          </td>
        </tr>
      </tbody>
      <tfoot>
        <tr>
          <th colspan="2" class="task">{{ $t('report.total') }}</th>
          <th class="num">
            <span class="worked-value total-value" data-test="report-total">
              {{ formatWorked(report.ms) }}
            </span>
          </th>
          <th class="num money total-value" data-test="report-earned">
            {{ fmt.money(report.earnedCents, report.currency) }}
          </th>
        </tr>
      </tfoot>
    </table>
  </div>
</template>

<style scoped>
.cust-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}
.cust {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: 1rem;
  margin: 0;
}
.dot {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  flex: none;
}
.card-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: var(--space-2);
}
.invoice-btn {
  gap: var(--space-2);
}
.report {
  width: 100%;
  border-collapse: collapse;
}
.report th,
.report td {
  text-align: left;
  padding: var(--space-2) var(--space-1);
  border-bottom: 1px solid var(--border);
}
.report thead th {
  font-size: 0.8rem;
  color: var(--text-muted);
  font-weight: 600;
}
.report .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.report .pos {
  width: 1%;
  text-align: right;
  padding-right: var(--space-3);
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
/* Copy icons stay hidden until their row is hovered (or the button itself is
   keyboard-focused), but keep their box so the columns never shift. */
.report tbody :deep(.copy) {
  opacity: 0;
  transition: opacity 0.12s ease;
}
.report tbody tr:hover :deep(.copy),
.report tbody :deep(.copy:focus-visible) {
  opacity: 1;
}
.worked-cell,
.amount-cell {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  justify-content: flex-end;
}
.worked-value {
  font-variant-numeric: tabular-nums;
}
/* the column head is the only control that cycles the time format */
.col-toggle {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: 0;
  background: none;
  border: none;
  border-radius: var(--radius-sm);
  font-size: 0.8rem;
  color: var(--text-muted);
}
.toggle-icon {
  flex: none;
  opacity: 0.7;
}
.col-toggle:hover {
  color: var(--primary);
}
.total-value {
  font-weight: 700;
}
.report td.money {
  color: var(--text-muted);
}
.report tfoot th {
  font-weight: 700;
  border-bottom: none;
  padding-top: var(--space-3);
}
.report tfoot th.money {
  color: var(--text);
}

/* Phone (PHONE_MAX_WIDTH): four columns cut the amount off the screen. Each
   row becomes two lines: the task across the width, then its time and amount
   under their column heads. The row number and the copy buttons go. */
@media (max-width: 640px) {
  .report tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 5.5rem 7rem;
    column-gap: var(--space-2);
    border-bottom: 1px solid var(--border);
  }
  .report th,
  .report td {
    border-bottom: none;
    padding: var(--space-1) 0;
  }
  .report .pos,
  .report .num :deep(.copy) {
    display: none;
  }
  .report tbody td.task {
    grid-column: 1 / -1;
  }
  /* under their heads, not flowed into the first free cells */
  .report tbody td.num {
    grid-column: 2;
  }
  .report tbody td.money {
    grid-column: 3;
  }
  .report tfoot tr {
    border-bottom: none;
  }
}
</style>
