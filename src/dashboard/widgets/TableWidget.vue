<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import type { TableProps } from '../catalog/props'
import { useReportSource } from '../data/useReportSource'
import { toTableData } from '../data/tableRows'
import { useWidgetFormat } from './useWidgetFormat'

// A ranked list, such as the tasks worked on longest: a name and a number per
// row, a bar behind it for scale, and the total under them.
// one object prop: Vue's compiler cannot read props from a z.infer type
const props = defineProps<{ config: TableProps }>()
const cfg = computed(() => props.config)
const { t } = useI18n()
const format = useWidgetFormat()
const { result, loaded } = useReportSource(() => cfg.value.source)

const dimension = computed(() => cfg.value.source.groupBy[0])
const data = computed(() =>
  toTableData(result.value, dimension.value, cfg.value.measure, cfg.value.limit),
)
const top = computed(() => Math.max(...data.value.rows.map((r) => r.value), 0))
const share = (value: number): string => `${top.value > 0 ? (value / top.value) * 100 : 0}%`
const show = (value: number): string => format.value(cfg.value.measure, value, data.value.currency)
</script>

<template>
  <div class="table-widget">
    <span class="table-label">{{ cfg.label }}</span>
    <p v-if="loaded && data.rows.length === 0" class="muted empty" data-test="table-empty">
      {{ t('widget.noData') }}
    </p>
    <ol v-else class="rows">
      <li v-for="row in data.rows" :key="row.key" class="row" data-test="table-row">
        <span class="bar" :style="{ width: share(row.value) }" aria-hidden="true" />
        <span v-if="row.color" class="dot" :style="{ background: row.color }" aria-hidden="true" />
        <span class="name">{{ format.label(dimension, row.key, row.label) }}</span>
        <span class="value">{{ show(row.value) }}</span>
      </li>
    </ol>
    <p v-if="data.rows.length" class="foot muted" data-test="table-total">
      <span v-if="data.more">{{ t('widget.moreRows', { count: data.more }) }}</span>
      <span class="total">{{ t('widget.total', { value: show(data.total) }) }}</span>
    </p>
  </div>
</template>

<style scoped>
.table-widget {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
}
.table-label {
  color: var(--text-muted);
  font-size: 0.85rem;
}
.rows {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.row {
  position: relative;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 2rem;
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius-sm);
  overflow: hidden;
}
/* the row's share of the largest one, behind its text */
.bar {
  position: absolute;
  inset: 0 auto 0 0;
  background: var(--primary-soft);
  border-radius: inherit;
}
.dot,
.name,
.value {
  position: relative;
}
.dot {
  flex: none;
  width: 8px;
  height: 8px;
  border-radius: 50%;
}
.name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.value {
  flex: none;
  font-variant-numeric: tabular-nums;
  font-weight: 500;
}
.foot {
  display: flex;
  justify-content: space-between;
  gap: var(--space-2);
  margin: 0;
  font-size: 0.8rem;
}
.total {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
}
.empty {
  margin: 0;
  font-size: 0.85rem;
}
</style>
