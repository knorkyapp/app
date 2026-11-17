<script setup lang="ts">
import { defineComponent, ref } from 'vue'
import {
  TooltipContent,
  TooltipPortal,
  TooltipProvider,
  TooltipRoot,
  TooltipTrigger,
  injectTooltipProviderContext,
} from 'reka-ui'
import { TOOLTIP_LAYER } from './layers'
import { focusArrivesWithoutTab, watchFocusOrigin } from './focusOrigin'

// The name of an icon-only button, shown on hover and on keyboard focus (Reka
// Tooltip), after a short delay. Wrap the one button or link in it:
//
//   <AppTooltip :label="$t('nav.settings')">
//     <BaseButton icon :aria-label="$t('nav.settings')">…</BaseButton>
//   </AppTooltip>
//
// The button keeps its own `aria-label`: that is its name. The tooltip only
// shows it to people who see the screen, so the button carries no `title`
// (the browser would show a second tip). `label` is already translated.
// `shortcut` (from useShortcut) is shown after it, as a <kbd>.
//
// A phone has no hover: the tooltip opens for the mouse and the keyboard,
// never for a tap, so it never covers what was just tapped. A focus opens it
// only when the Tab key brought it (./focusOrigin.ts): a dialog, sheet or
// menu gives the focus back to its button on closing, and that must not bring
// the tooltip up.
//
// The delay comes from the `TooltipProvider` at the app's root (App.vue). With
// none around (a component mounted alone, in a test), the tooltip brings its
// own, with Reka's default delay.
defineProps<{ label: string; shortcut?: string | null }>()

const provided = injectTooltipProviderContext(null) !== null
/** Renders its slot as is, when a provider is already there. */
const PassThrough = defineComponent(
  (_, { slots }) =>
    () =>
      slots.default?.(),
)
const Provider = provided ? PassThrough : TooltipProvider

watchFocusOrigin()
const open = ref(false)
const trigger = ref<{ $el?: Element } | null>(null)
// Reka opens on any focus without a pointer pressed; the ones Tab did not
// bring are turned down here.
function setOpen(next: boolean) {
  if (next && focusArrivesWithoutTab(trigger.value?.$el)) return
  open.value = next
}

/** Room kept between the tooltip and the screen's edge. */
const EDGE = 8
</script>

<template>
  <component :is="Provider">
    <TooltipRoot :open="open" @update:open="setOpen">
      <TooltipTrigger ref="trigger" as-child>
        <slot />
      </TooltipTrigger>
      <TooltipPortal>
        <TooltipContent
          class="app-tooltip"
          side="bottom"
          :side-offset="6"
          :collision-padding="EDGE"
          :style="{ zIndex: TOOLTIP_LAYER }"
        >
          {{ label }}
          <kbd v-if="shortcut" class="app-tooltip-kbd">{{ shortcut }}</kbd>
        </TooltipContent>
      </TooltipPortal>
    </TooltipRoot>
  </component>
</template>

<!-- Not scoped: the tooltip is drawn in the page's portal, outside this tree. -->
<style>
.app-tooltip-kbd {
  margin-left: var(--space-2);
  font: inherit;
  opacity: 0.75;
}

.app-tooltip {
  max-width: calc(100vw - 16px);
  padding: var(--space-1) var(--space-2);
  background: var(--text);
  color: var(--surface);
  border-radius: var(--radius-sm);
  font-size: 0.8rem;
  line-height: 1.3;
  pointer-events: none;
  user-select: none;
}
</style>
