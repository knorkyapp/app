<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ChartProps } from '../catalog/props'
import { useReportSource } from '../data/useReportSource'
import { toChartData } from '../data/series'
import { chartOption } from './chartOption'
import { useEChart } from './useEChart'
import { useWidgetFormat } from './useWidgetFormat'

// one object prop: Vue's compiler cannot read props from a z.infer type
const props = defineProps<{ config: ChartProps }>()
const cfg = computed(() => props.config)
const { t } = useI18n()
const format = useWidgetFormat()

const { result, loaded, range } = useReportSource(() => cfg.value.source)

const data = computed(() => {
  const raw = toChartData(result.value, cfg.value.source.groupBy, cfg.value.measure, range.value)
  const [outer, inner] = cfg.value.source.groupBy
  return {
    ...raw,
    categories: raw.categories.map((c) => ({ ...c, label: format.label(outer, c.key, c.label) })),
    series: raw.series.map((s) => ({
      ...s,
      label: inner ? format.label(inner, s.key, s.label) : s.label,
    })),
  }
})
const empty = computed(() => loaded.value && result.value.groups.length === 0)

const el = ref<HTMLElement | null>(null)
useEChart(el, (theme) =>
  chartOption(data.value, cfg.value, theme, (v) =>
    format.value(cfg.value.measure, v, data.value.currency),
  ),
)

// what a screen reader hears instead of the canvas
const summary = computed(() =>
  data.value.categories
    .map((c, i) => {
      const v = data.value.series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0)
      return `${c.label}: ${format.value(cfg.value.measure, v, data.value.currency)}`
    })
    .join(', '),
)
</script>

<template>
  <div class="chart-widget">
    <div ref="el" class="chart-canvas" role="img" :aria-label="summary" />
    <p v-if="empty" class="chart-empty">{{ t('widget.noData') }}</p>
  </div>
</template>

<style scoped>
.chart-widget {
  position: relative;
  width: 100%;
  height: 100%;
  min-height: 160px;
}
.chart-canvas {
  position: absolute;
  inset: 0;
}
.chart-empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  margin: 0;
  color: var(--text-muted);
}
</style>
