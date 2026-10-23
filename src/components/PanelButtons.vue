<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { CircleDot, SlidersHorizontal } from '@lucide/vue'
import { ISSUES_PANEL_ID, REPORT_PANEL_ID } from '@/panels/registry'

// The buttons that open the side panels: the right rail stacks them on a wide
// screen, the status bar lines them up on a phone. Both work in the browser
// too: there the issue trackers are reached through the account.
const route = useRoute()
const router = useRouter()

const openPanel = computed(() => route.query.panel)

// same-path navigation: the guard deliberately leaves these alone, which is what
// lets a panel be closed at all
function toggle(id: string): void {
  void router.replace({
    path: route.path,
    query: { ...route.query, panel: openPanel.value === id ? undefined : id },
  })
}
</script>

<template>
  <div class="panel-buttons">
    <button
      type="button"
      class="pb-item"
      :class="{ active: openPanel === ISSUES_PANEL_ID }"
      data-test="rightbar-issues"
      :title="$t('nav.issues')"
      :aria-label="$t('nav.issues')"
      :aria-pressed="openPanel === ISSUES_PANEL_ID"
      @click="toggle(ISSUES_PANEL_ID)"
    >
      <CircleDot :size="16" />
    </button>
    <button
      type="button"
      class="pb-item"
      :class="{ active: openPanel === REPORT_PANEL_ID }"
      data-test="rightbar-report"
      :title="$t('nav.report')"
      :aria-label="$t('nav.report')"
      :aria-pressed="openPanel === REPORT_PANEL_ID"
      @click="toggle(REPORT_PANEL_ID)"
    >
      <SlidersHorizontal :size="16" />
    </button>
  </div>
</template>

<style scoped>
.panel-buttons {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}
.pb-item {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* the rail makes them larger (RightBar.vue); the phone's status bar keeps these */
  width: var(--pb-size, 24px);
  height: var(--pb-size, 24px);
  border: none;
  background: transparent;
  border-radius: var(--radius-sm);
  color: var(--text-muted);
  cursor: pointer;
  padding: 0;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.pb-item svg {
  width: var(--pb-icon, 16px);
  height: var(--pb-icon, 16px);
}
.pb-item:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.pb-item.active {
  color: var(--primary);
}
</style>
