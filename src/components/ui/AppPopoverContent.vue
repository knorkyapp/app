<script setup lang="ts">
import { PopoverContent, PopoverPortal } from 'reka-ui'
import { POPOVER_LAYER } from './layers'

// The floating part of a popup (Reka Popover): over the page at
// POPOVER_LAYER, placed by its trigger and kept on the screen, moved aside or
// to the other side when the edge is near. Reka brings the rest: Escape and a
// press outside close it, and the focus goes back to the trigger. Opened from
// inside a dialog or drawer, Escape closes the popup alone.
//
// Use inside a `PopoverRoot`, after its `PopoverTrigger` (or a
// `PopoverAnchor`, for a popup placed against more than its trigger). The
// slot draws the box: its classes and scoped styles stay the caller's. A box
// as wide as it likes stays on the screen with
// `max-width: calc(100vw - 16px)`, and as tall with
// `max-height: var(--reka-popover-content-available-height)`. Attributes
// (`data-test`, `@open-auto-focus`) land on the popup.
defineOptions({ inheritAttrs: false })

withDefaults(
  defineProps<{
    side?: 'top' | 'bottom' | 'left' | 'right'
    align?: 'start' | 'center' | 'end'
    sideOffset?: number
  }>(),
  { side: 'bottom', align: 'start', sideOffset: 4 },
)

/** Room kept between the popup and the screen's edge. */
const EDGE = 8
</script>

<template>
  <PopoverPortal>
    <PopoverContent
      v-bind="$attrs"
      class="app-popover"
      :side="side"
      :align="align"
      :side-offset="sideOffset"
      :collision-padding="EDGE"
      :style="{ zIndex: POPOVER_LAYER }"
    >
      <slot />
    </PopoverContent>
  </PopoverPortal>
</template>

<!-- Not scoped: the box inside is the caller's. -->
<style>
.app-popover:focus {
  outline: none;
}
</style>
