<script setup lang="ts">
import { Check } from '@lucide/vue'
import type { WeeklyGoal } from '@/utils/workGoal'

// The week's bar: the fill for what is tracked, a mark for each goal, and on
// the collapsed card the time still left to the next goal riding on it.
defineProps<{
  bar: WeeklyGoal
  compact?: boolean
  /** Empty text means "all reached": the badge shows a tick instead. */
  badge?: { text: string; frac: number; inside: boolean } | null
  title?: string
}>()

const pct = (frac: number) => `${(frac * 100).toFixed(2)}%`
</script>

<template>
  <div class="bar" :class="[`zone-${bar.zone}`, { compact }]" data-test="goal-bar" :title="title">
    <div class="fill" data-test="goal-fill" :style="{ width: pct(bar.fillFrac) }" />
    <div
      v-for="m in bar.markers"
      :key="m.id"
      class="marker"
      :class="{ last: m.frac === 1 }"
      data-test="goal-marker"
      :style="{ left: pct(m.frac) }"
    />
    <!-- collapsed card: the remaining time sits on the bar, at the point it
         is counted from, rather than as a line of prose beneath it -->
    <span
      v-if="badge"
      class="bar-badge"
      :class="{ inside: badge.inside }"
      data-test="goal-bar-badge"
      :style="{ left: pct(badge.frac) }"
    >
      <template v-if="badge.text">{{ badge.text }}</template>
      <Check v-else :size="11" :stroke-width="3" data-test="goal-bar-done" />
    </span>
  </div>
</template>

<style scoped>
/* markers and the badge sit above the fill; keep them visible by not clipping */
.bar {
  position: relative;
  height: 12px;
  border-radius: 999px;
  background: var(--surface-hover);
  overflow: visible;
}
/* the collapsed bar carries a label, so it is a meter rather than a rule */
.bar.compact {
  height: 16px;
}
.fill {
  height: 100%;
  border-radius: 999px;
  transition: width 0.2s ease;
  background: var(--primary);
}
.bar.zone-under-min .fill {
  background: #e8a13c; /* amber */
}
.bar.zone-exceeded .fill {
  background: #8b5cf6; /* accent (non-green) */
}
/* The one number the collapsed card still spells out, anchored to the fill
   edge: everything left of it is done, and this is what is left to the next
   goal. It has no pointer events so the bar's own tooltip stays reachable. */
.bar-badge {
  position: absolute;
  top: 50%;
  display: inline-flex;
  align-items: center;
  margin-left: var(--space-1);
  transform: translateY(-50%);
  font-size: 0.62rem;
  font-weight: 700;
  line-height: 1;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
  pointer-events: none;
}
/* no empty track left to write on — hang the label inside the fill instead */
.bar-badge.inside {
  margin-left: calc(var(--space-1) * -1);
  transform: translate(-100%, -50%);
  color: var(--on-primary);
}
/* on the amber fill white would wash out; on violet it is the readable one */
.bar.zone-under-min .bar-badge.inside {
  color: #4a2e05;
}
.bar.zone-exceeded .bar-badge.inside {
  color: #fff;
}
.marker {
  position: absolute;
  top: -2px;
  width: 2px;
  height: 16px;
  transform: translateX(-1px);
  background: var(--text);
  opacity: 0.55;
}
.bar.compact .marker {
  height: 20px;
}
.marker.last {
  opacity: 0.85;
}
</style>
