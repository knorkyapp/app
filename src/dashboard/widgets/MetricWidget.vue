<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { MetricProps } from '../catalog/props'
import { useReportSource } from '../data/useReportSource'
import { mainCurrency, valueOf } from '../data/series'
import { useWidgetFormat } from './useWidgetFormat'

// one object prop: Vue's compiler cannot read props from a z.infer type
const props = defineProps<{ config: MetricProps }>()
const cfg = computed(() => props.config)
const { t } = useI18n()
const format = useWidgetFormat()

const { result, previous } = useReportSource(
  () => cfg.value.source,
  () => cfg.value.compare === 'previousPeriod',
)

const currency = computed(() =>
  cfg.value.measure === 'amount' ? mainCurrency(result.value.totals) : null,
)
const now = computed(() => valueOf(result.value.totals, cfg.value.measure, currency.value))
const before = computed(() =>
  previous.value ? valueOf(previous.value.totals, cfg.value.measure, currency.value) : null,
)
const change = computed(() => {
  if (before.value === null || before.value === 0) return null
  return Math.round(((now.value - before.value) / before.value) * 100)
})
</script>

<template>
  <div class="metric">
    <span class="metric-label">{{ cfg.label }}</span>
    <span class="metric-value">{{ format.value(cfg.measure, now, currency) }}</span>
    <span
      v-if="change !== null"
      class="metric-change"
      :class="{ up: change > 0, down: change < 0 }"
    >
      {{ t('widget.vsPrevious', { change: (change > 0 ? '+' : '') + change }) }}
    </span>
  </div>
</template>

<style scoped>
.metric {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}
.metric-label {
  color: var(--text-muted);
  font-size: 0.85rem;
}
.metric-value {
  font-size: 1.6rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.metric-change {
  color: var(--text-muted);
  font-size: 0.8rem;
}
.metric-change.up {
  color: var(--success);
}
.metric-change.down {
  color: var(--danger);
}
</style>
