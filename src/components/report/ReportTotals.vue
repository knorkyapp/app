<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useFormat } from '@/composables/useFormat'
import { useBreakTotal } from '@/composables/useBreakTotal'
import type { ReportTotals as Totals } from '@/utils/report/types'

const props = defineProps<{ totals: Totals; unresolvedCount: number }>()
const { t } = useI18n()
const fmt = useFormat()
const breaks = useBreakTotal()
</script>

<template>
  <div class="report-totals card">
    <div class="stats">
      <div class="stat">
        <span class="value">{{ fmt.duration(props.totals.ms) }}</span>
        <span class="label">{{ $t('report.hours') }}</span>
      </div>
      <div class="stat">
        <span class="value">{{ fmt.duration(props.totals.billableMs) }}</span>
        <span class="label">{{ $t('report.billableHours') }}</span>
      </div>
      <div class="stat">
        <!-- a group can span currencies: one amount per line -->
        <span class="value amounts">
          <span v-for="amount in props.totals.amounts" :key="amount.currency">
            {{ fmt.money(amount.cents, amount.currency) }}
          </span>
        </span>
        <span class="label">{{ $t('report.amount') }}</span>
      </div>
      <div v-if="breaks.ms.value > 0" class="stat" data-test="report-breaks">
        <span class="value">{{ fmt.duration(breaks.ms.value) }}</span>
        <span class="label">{{ $t('report.breaks') }}</span>
      </div>
    </div>
    <p v-if="props.unresolvedCount > 0" class="notice muted" data-test="report-unresolved">
      {{ t('report.unresolved', { count: props.unresolvedCount }) }}
    </p>
  </div>
</template>

<style scoped>
.report-totals {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.stats {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-4);
}
.stat {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}
.value {
  font-weight: 700;
  font-size: 1.1rem;
  font-variant-numeric: tabular-nums;
}
.amounts {
  display: flex;
  flex-direction: column;
}
.label {
  color: var(--text-muted);
  font-size: 0.8rem;
}
.notice {
  font-size: 0.85rem;
}
</style>
