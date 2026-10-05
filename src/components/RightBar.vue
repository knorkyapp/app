<script setup lang="ts">
import PanelButtons from '@/components/PanelButtons.vue'
</script>

<template>
  <!-- The rail stands up on web too, carrying whichever panels apply there. -->
  <aside class="rightbar" data-test="rightbar">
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
  width: calc(28px + var(--gutter));
  margin-left: calc(-1 * var(--gutter));
  padding: var(--space-2) 0;
  background: var(--surface);
  min-height: 0;
}
.rb-buttons {
  flex-direction: column;
}
</style>
