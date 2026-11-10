<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { buildWeeks, type ContribDay } from '@/utils/contributions'
import { formatDate } from '@/utils/datetime'
import { useSettingsStore } from '@/stores/settings'
import { useFormat } from '@/composables/useFormat'

const props = defineProps<{ daily: Map<string, number>; weeks?: number }>()
const settings = useSettingsStore()
const fmt = useFormat()

const cols = computed(() =>
  buildWeeks(props.daily, new Date(), props.weeks ?? 53, fmt.weekStart.value),
)

// short month name above the column where a new month starts, in the app's
// language (not the browser's)
const monthLabels = computed(() => {
  const monthFmt = new Intl.DateTimeFormat(settings.locale, { month: 'short' })
  let prev = -1
  return cols.value.map((col) => {
    const d = new Date(col[0].date + 'T00:00')
    if (d.getMonth() !== prev) {
      prev = d.getMonth()
      return monthFmt.format(d)
    }
    return ''
  })
})

// The year runs left to right, today at the right edge. When it is wider than
// the card (a phone), open on today rather than on last year.
const scroller = ref<HTMLElement | null>(null)
async function showToday() {
  await nextTick()
  if (scroller.value) scroller.value.scrollLeft = scroller.value.scrollWidth
}
onMounted(showToday)
watch(cols, showToday)

function tip(day: ContribDay): string {
  if (day.future) return ''
  return `${fmt.duration(day.ms)} · ${formatDate(day.date + 'T00:00', settings.dateFormat, settings.locale)}`
}
</script>

<template>
  <div class="graph">
    <!-- a stop of its own, so the arrow keys can scroll back through the year -->
    <div
      ref="scroller"
      class="scroll"
      data-test="graph-scroll"
      role="region"
      tabindex="0"
      :aria-label="$t('dashboard.activity')"
    >
      <div class="months">
        <span v-for="(label, i) in monthLabels" :key="i" class="month">{{ label }}</span>
      </div>
      <div class="grid">
        <div v-for="(col, ci) in cols" :key="ci" class="col">
          <span
            v-for="day in col"
            :key="day.date"
            class="cell"
            :class="[`lvl-${day.level}`, { future: day.future }]"
            :title="tip(day)"
            :data-test="`cell-${day.date}`"
          />
        </div>
      </div>
    </div>
    <div class="legend">
      <span class="muted">{{ $t('dashboard.less') }}</span>
      <span class="cell lvl-0" />
      <span class="cell lvl-1" />
      <span class="cell lvl-2" />
      <span class="cell lvl-3" />
      <span class="cell lvl-4" />
      <span class="muted">{{ $t('dashboard.more') }}</span>
    </div>
  </div>
</template>

<style scoped>
.graph {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.scroll {
  overflow-x: auto;
  padding-bottom: var(--space-1);
}
.months {
  display: flex;
  gap: 3px;
  margin-bottom: 4px;
}
.month {
  flex: 0 0 11px;
  /* a column wide, the name running on over the empty labels after it: wider
     than its column, each name pushed the rest right, and by the year's end
     "Okt" sat past the last column */
  min-width: 0;
  font-size: 0.65rem;
  color: var(--text-muted);
  white-space: nowrap;
}
.grid {
  display: flex;
  gap: 3px;
}
.col {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.cell {
  width: 11px;
  height: 11px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--text) 8%, transparent);
}
.cell.lvl-1 {
  background: #9be9a8;
}
.cell.lvl-2 {
  background: #40c463;
}
.cell.lvl-3 {
  background: #30a14e;
}
.cell.lvl-4 {
  background: #216e39;
}
.cell.future {
  background: transparent;
}
.legend {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 0.72rem;
}
.legend .cell {
  width: 10px;
  height: 10px;
}
</style>
