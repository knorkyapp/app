<script setup lang="ts">
import type { LexwareLineItem } from '@/integrations/lexware/types'
import { useFormat } from '@/composables/useFormat'
import { useIsPhone } from '@/composables/useIsPhone'

// The lines of the invoice about to be sent. Built from the payload, not the
// report: the mapper drops any line that rounds to zero hours, and a preview
// that shows a line Lexware will never see is a preview of a different invoice.
defineProps<{
  items: LexwareLineItem[]
  totalCents: number
  currency: string
}>()

const fmt = useFormat()
// Four columns run past a phone's screen, and the amount is the one cut off.
// There, the hours and the rate move under the task's name.
const isPhone = useIsPhone()

/**
 * The rate as an integer number of cents, back out of the line item. The
 * mapper writes exactly one of `netAmount` / `grossAmount`, chosen by the
 * client's tax type, and both are that same rate in euros.
 */
const rateCents = (item: LexwareLineItem): number =>
  Math.round((item.unitPrice.netAmount ?? item.unitPrice.grossAmount ?? 0) * 100)

/**
 * What Lexware will compute for this line, by the same arithmetic the mapper
 * uses for `expectedTotalCents`. Anything else would print a money column
 * that does not add up to the total underneath it.
 */
const lineCents = (item: LexwareLineItem): number => Math.round(item.quantity * rateCents(item))
</script>

<template>
  <table class="lines">
    <thead>
      <tr>
        <th>{{ $t('report.task') }}</th>
        <template v-if="!isPhone">
          <th class="num">{{ $t('report.hours') }}</th>
          <th class="num">{{ $t('invoice.rate') }}</th>
        </template>
        <th class="num">{{ $t('invoice.lineNet') }}</th>
      </tr>
    </thead>
    <tbody>
      <tr v-for="(row, index) in items" :key="index" data-test="invoice-line">
        <td>
          <!-- A line with an issue is named after it and described by the
               task; one without is named after the task alone. -->
          <div class="task">
            <span v-if="row.description" class="ident muted">{{ row.name }}</span>
            <span>{{ row.description ?? row.name }}</span>
            <span v-if="isPhone" class="calc muted" data-test="invoice-line-calc">
              {{
                $t('invoice.lineCalc', {
                  hours: row.quantity.toFixed(2),
                  rate: fmt.money(rateCents(row), currency),
                })
              }}
            </span>
          </div>
        </td>
        <template v-if="!isPhone">
          <td class="num">{{ row.quantity.toFixed(2) }}</td>
          <td class="num">{{ fmt.money(rateCents(row), currency) }}</td>
        </template>
        <td class="num" :data-cents="lineCents(row)">
          {{ fmt.money(lineCents(row), currency) }}
        </td>
      </tr>
    </tbody>
    <tfoot>
      <tr>
        <th :colspan="isPhone ? 1 : 3">{{ $t('invoice.netTotal') }}</th>
        <th class="num" data-test="invoice-total" :data-cents="totalCents">
          {{ fmt.money(totalCents, currency) }}
        </th>
      </tr>
    </tfoot>
  </table>
</template>

<style scoped>
.lines {
  width: 100%;
  border-collapse: collapse;
}
.lines th,
.lines td {
  text-align: left;
  padding: var(--space-2) var(--space-1);
  border-bottom: 1px solid var(--border);
}
.lines .num {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.lines thead th {
  font-size: 0.8rem;
  color: var(--text-muted);
  font-weight: 600;
}
.lines tfoot th {
  font-weight: 700;
  border-bottom: none;
}
.task {
  display: flex;
  flex-direction: column;
}
.ident,
.calc {
  font-size: 0.78rem;
  font-variant-numeric: tabular-nums;
}
</style>
