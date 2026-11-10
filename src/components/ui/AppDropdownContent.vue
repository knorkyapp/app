<script setup lang="ts">
import { DropdownMenuContent, DropdownMenuPortal } from 'reka-ui'
import { MENU_LAYER } from './layers'

// The list of a dropdown menu (Reka DropdownMenu): our box, over the page at
// MENU_LAYER, placed by the trigger and kept on the screen. Reka brings the
// keyboard: arrow keys, Home/End, typing a name's first letters, Escape, and
// a click outside closes it. The arrow keys go round, from the last item to
// the first.
//
// Use inside a `DropdownMenuRoot :modal="false"`, after its `DropdownMenuTrigger`.
// Not modal: a modal menu hides the rest of the page from screen readers with
// aria-hidden while its buttons stay focusable, and a menu is no dialog. Its items
// are Reka's `DropdownMenuItem` with the class `app-menu-item` (and `danger`
// for a destructive one), separators `DropdownMenuSeparator` with
// `app-menu-sep`. Attributes (`class`, `style`, `data-test`) land on the list.
defineOptions({ inheritAttrs: false })

withDefaults(
  defineProps<{
    side?: 'top' | 'bottom' | 'left' | 'right'
    align?: 'start' | 'center' | 'end'
    sideOffset?: number
    /** What the list is placed against, when not its trigger. */
    reference?: HTMLElement | null
  }>(),
  { side: 'bottom', align: 'start', sideOffset: 4, reference: undefined },
)

/** Room kept between the list and the screen's edge. */
const EDGE = 8
</script>

<template>
  <DropdownMenuPortal>
    <DropdownMenuContent
      v-bind="$attrs"
      class="app-menu"
      :side="side"
      :align="align"
      :side-offset="sideOffset"
      :reference="reference ?? undefined"
      :collision-padding="EDGE"
      loop
      :style="{ zIndex: MENU_LAYER }"
    >
      <slot />
    </DropdownMenuContent>
  </DropdownMenuPortal>
</template>

<!-- Not scoped: the items are the caller's, and carry these classes. -->
<style>
.app-menu {
  min-width: 180px;
  max-width: calc(100vw - 16px);
  max-height: var(--reka-dropdown-menu-content-available-height);
  overflow-y: auto;
  margin: 0;
  padding: var(--space-1);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  box-shadow: 0 8px 24px rgba(20, 30, 50, 0.18);
}
.app-menu:focus {
  outline: none;
}
.app-menu-item {
  display: block;
  width: 100%;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-sm);
  color: var(--text);
  text-align: left;
  text-decoration: none;
  cursor: pointer;
  outline: none;
  user-select: none;
}
.app-menu-item[data-highlighted] {
  background: var(--surface-hover);
}
.app-menu-item[data-disabled] {
  opacity: 0.5;
  cursor: default;
}
.app-menu-item.danger {
  color: var(--danger);
}
.app-menu-item.danger[data-highlighted] {
  background: color-mix(in srgb, var(--danger) 14%, transparent);
}
.app-menu-sep {
  height: 1px;
  margin: var(--space-1) 0;
  background: var(--border);
}
</style>
