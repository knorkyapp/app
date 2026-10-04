<script setup lang="ts">
import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from '@/stores/settings'
import type { SidebarDrag } from '@/composables/useSidebarWidth'

// The seam between the sidebar and the content: drag it, or use the arrow
// keys, to set the sidebar's width.
defineProps<{ width: number; drag: SidebarDrag }>()
</script>

<template>
  <div
    class="sidebar-handle"
    data-test="sidebar-resize"
    role="separator"
    tabindex="0"
    aria-orientation="vertical"
    :aria-label="$t('nav.resizeSidebar')"
    :aria-valuenow="width"
    :aria-valuemin="SIDEBAR_MIN_WIDTH"
    :aria-valuemax="SIDEBAR_MAX_WIDTH"
    @pointerdown="drag.onPointerDown"
    @keydown="drag.onKeydown"
  />
</template>

<style scoped>
/* A grab strip astride the sidebar's right edge. It reaches past the edge so
   the cursor changes exactly where the seam looks grabbable, and paints a soft
   accent line while hovered or dragged so the affordance is discoverable. */
.sidebar-handle {
  position: absolute;
  top: 0;
  bottom: 0;
  right: -5px;
  width: 11px;
  z-index: 1;
  cursor: col-resize;
  touch-action: none;
}
/* The line grows out from the middle of the seam as it fades in, and only after
   the pointer has rested a moment — brushing past must not flash it. Hover
   shows it in the accent softened towards the border; a drag turns it fully on. */
.sidebar-handle::after {
  content: '';
  position: absolute;
  top: var(--space-2);
  bottom: var(--space-2);
  left: 4px;
  width: 3px;
  border-radius: 2px;
  background: color-mix(in srgb, var(--primary) 55%, var(--border));
  opacity: 0;
  transform: scaleY(0.4);
  transition:
    opacity 0.18s ease-out,
    transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1),
    background 0.12s ease;
}
.sidebar-handle:hover::after,
.sidebar-handle:focus-visible::after {
  opacity: 1;
  transform: scaleY(1);
  transition-delay: 0.08s;
}
:global(body.panel-dragging) .sidebar-handle::after {
  opacity: 1;
  transform: scaleY(1);
  background: var(--primary);
  transition-delay: 0s;
}
@media (prefers-reduced-motion: reduce) {
  .sidebar-handle::after {
    transition: none;
    transform: none;
  }
}
</style>
