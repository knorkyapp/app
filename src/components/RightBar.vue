<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { CircleDot, SlidersHorizontal } from '@lucide/vue'
import { isTauri } from '@/storage'
import { ISSUES_PANEL_ID, REPORT_PANEL_ID } from '@/panels/registry'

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
  <!-- Each entry gates itself rather than the rail gating them all: Issues
       needs the desktop shell, the report does not. So the rail stands up on
       web too, carrying whatever applies there. -->
  <aside class="rightbar" data-test="rightbar">
    <button
      v-if="isTauri()"
      type="button"
      class="rb-item"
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
      class="rb-item"
      :class="{ active: openPanel === REPORT_PANEL_ID }"
      data-test="rightbar-report"
      :title="$t('nav.report')"
      :aria-label="$t('nav.report')"
      :aria-pressed="openPanel === REPORT_PANEL_ID"
      @click="toggle(REPORT_PANEL_ID)"
    >
      <SlidersHorizontal :size="16" />
    </button>
  </aside>
</template>

<style scoped>
/* Part of the white frame around the content well — borderless, like the
   sidebar and the status bar.

   Mirror of the TitleBar/StatusBar centering trick, on the other axis: the
   white gutter between the well and this rail blends into it, so an icon
   centred in the rail alone reads too far right. Grow the rail by --gutter and
   pull it back with a negative left margin — its white now covers that gutter
   and the icons centre across the full visual band, while the well stays put. */
.rightbar {
  /* Deliberately NOT position: relative. The title bar is 50px + --gutter tall
     with a negative bottom margin, so its window buttons (height: 100%) reach
     8px into this grid. A positioned rail comes later in the DOM and would
     paint over that band, clipping the bottom of the close button. Nothing
     painted sits under the rail's own overlap — only .app's background — so it
     has no reason to be lifted. */
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-1);
  width: calc(28px + var(--gutter));
  margin-left: calc(-1 * var(--gutter));
  padding: var(--space-2) 0;
  background: var(--surface);
  min-height: 0;
}
.rb-item {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 24px;
  height: 24px;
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
.rb-item:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.rb-item.active {
  color: var(--primary);
}
</style>
