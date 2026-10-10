<script setup lang="ts">
import type { DashboardStats } from '@/utils/clientStats'

/**
 * The one supporting number a scope header carries: how many days of this month
 * were worked. It is a subtitle to the heading above it — never a card, never a
 * box — because the header it sits in is the page's top-level element.
 *
 * Tracked time and earnings stay out of it. Both are answered better where
 * they are asked (the goal card, the report), and a header is not the place to
 * put money on screen.
 */
defineProps<{ stats: DashboardStats }>()
</script>

<template>
  <p class="stat-bar">
    <span class="stat-value" data-test="days-month">{{ stats.daysThisMonth }}</span>
    <span class="stat-label">{{ $t('dashboard.daysThisMonth', stats.daysThisMonth) }}</span>
  </p>
</template>

<style scoped>
.stat-bar {
  margin: 0;
  display: flex;
  align-items: baseline;
  gap: var(--space-1);
  min-width: 0;
  font-size: 0.8rem;
  color: var(--text-muted);
}
/* the only figure in the line, so it is the only thing at full contrast */
.stat-value {
  font-weight: 600;
  color: var(--text);
  font-variant-numeric: tabular-nums;
}
.stat-label {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
