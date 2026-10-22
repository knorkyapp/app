<script setup lang="ts">
import { CalendarDays } from '@lucide/vue'
import PanelButtons from '@/components/PanelButtons.vue'
</script>

<template>
  <!-- The rail stands up on web too, carrying whichever panels apply there. -->
  <aside class="rightbar" data-test="rightbar">
    <!-- the calendar is a page, not a panel: a link, a step away from anywhere -->
    <RouterLink
      to="/calendar"
      class="rb-link"
      data-test="rightbar-calendar"
      :title="$t('nav.calendar')"
      :aria-label="$t('nav.calendar')"
    >
      <CalendarDays :size="18" />
    </RouterLink>
    <PanelButtons class="rb-buttons" />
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
  /* 32px buttons, 18px icons, 8px apart: a comfortable mouse target, above
     WCAG 2.2's 24px minimum, on Fluent's 32px "medium" step */
  gap: var(--space-2);
  width: calc(40px + var(--gutter));
  margin-left: calc(-1 * var(--gutter));
  padding: var(--space-2) 0;
  background: var(--surface);
  min-height: 0;
}
.rb-buttons {
  flex-direction: column;
  gap: var(--space-2);
  --pb-size: 32px;
  --pb-icon: 18px;
}
/* looks like the panel buttons below it */
.rb-link {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: var(--radius-sm);
  color: var(--text-muted);
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.rb-link:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.rb-link.router-link-active {
  color: var(--primary);
}
</style>
