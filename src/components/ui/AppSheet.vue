<script setup lang="ts">
import { watch } from 'vue'
import { DialogContent, DialogOverlay, DialogRoot, DialogTitle, VisuallyHidden } from 'reka-ui'
import { useDialogFocus, type InitialFocus } from '@/composables/useDialogFocus'
import { DRAWER_LAYER } from './layers'

// A modal panel at the edge of the screen: a drawer that slides in from the
// right, or a sheet that slides up from the bottom. The keyboard is
// AppDialog's — Tab stays inside, Escape closes, the page behind does not
// scroll, and the focus goes back to where it was on closing — and so is a
// click on the backdrop, which closes it.
//
// A drawer is open for as long as it is mounted, like AppDialog. A sheet that
// stays mounted passes `open` instead, so it can slide away again on closing.
//
// The panel names itself for screen readers with a `DialogTitle` (from
// reka-ui) somewhere in the slot, or with `hidden-title` when it shows none.
// Attributes (`class`, `style`, `data-test`, ...) land on the panel.
defineOptions({ inheritAttrs: false })

const props = withDefaults(
  defineProps<{
    /** Which edge it comes from. */
    side?: 'right' | 'bottom'
    /** Shown; leave it out for a panel the parent shows with `v-if`. */
    open?: boolean
    /** The name screen readers announce, for a panel without a visible title. */
    hiddenTitle?: string
    /** A drawer's width, on a screen wide enough for it; narrower, the whole width. */
    width?: string
    /** See ./layers.ts. */
    zIndex?: number
    /** What takes the focus on opening; by default the first thing Tab reaches. */
    initialFocus?: InitialFocus
    /** `data-test` of the backdrop. */
    overlayTest?: string
  }>(),
  {
    side: 'right',
    open: true,
    hiddenTitle: undefined,
    width: '420px',
    zIndex: DRAWER_LAYER,
    initialFocus: undefined,
    overlayTest: undefined,
  },
)
const emit = defineEmits<{ close: [] }>()

const { onOpenAutoFocus, onCloseAutoFocus, noteOpener } = useDialogFocus(() => props.initialFocus)
// before the panel renders, while the focus is still where it was opened from
watch(
  () => props.open,
  (open) => open && noteOpener(),
  { flush: 'pre' },
)

function onOpenChange(open: boolean) {
  if (!open) emit('close')
}

// Only a click on the backdrop itself closes the panel (below). A press
// anywhere else outside it — a toast, say — leaves it open, as AppDialog does.
function keepOpen(event: Event) {
  event.preventDefault()
}
</script>

<template>
  <DialogRoot :open="open" @update:open="onOpenChange">
    <DialogOverlay
      class="app-sheet-overlay"
      :class="`side-${side}`"
      :style="{ zIndex }"
      :data-test="overlayTest"
      @click.self="emit('close')"
    >
      <!-- no panel has a DialogDescription: described by nothing, not by a missing id -->
      <DialogContent
        v-bind="{ ...$attrs, 'aria-describedby': undefined }"
        class="app-sheet"
        :class="[`side-${side}`, { card: side === 'right' }]"
        :style="side === 'right' ? { width: `min(${width}, 100%)` } : undefined"
        aria-modal="true"
        @open-auto-focus="onOpenAutoFocus"
        @close-auto-focus="onCloseAutoFocus"
        @pointer-down-outside="keepOpen"
      >
        <VisuallyHidden v-if="hiddenTitle" as-child>
          <DialogTitle>{{ hiddenTitle }}</DialogTitle>
        </VisuallyHidden>
        <slot />
      </DialogContent>
    </DialogOverlay>
  </DialogRoot>
</template>

<style scoped>
.app-sheet-overlay {
  position: fixed;
  inset: 0;
  display: flex;
  background: rgba(20, 28, 44, 0.35);
}
.app-sheet-overlay.side-right {
  justify-content: flex-end;
}
.app-sheet-overlay.side-bottom {
  align-items: flex-end;
}
/* positioned, so the hidden title is placed inside the panel */
.app-sheet {
  position: relative;
  overflow-y: auto;
  outline: none;
}
.side-right.app-sheet {
  height: 100%;
  border-radius: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}
.side-bottom.app-sheet {
  width: 100%;
  max-height: 75vh;
  padding: var(--space-2) var(--space-4) calc(var(--space-4) + var(--gutter));
  background: var(--surface);
  border-top: 1px solid var(--border);
  border-radius: 16px 16px 0 0;
  box-shadow: 0 -8px 24px rgba(20, 30, 50, 0.18);
  /* a swipe that lets go short of closing springs back */
  transition: transform 0.12s ease;
}

/* A drawer slides in. A sheet slides up over a backdrop that fades in, and
   back down as it closes: Reka keeps it until the animation has run. */
.side-right.app-sheet[data-state='open'] {
  animation: app-sheet-in-right 0.18s ease-out;
}
.side-bottom.app-sheet-overlay[data-state='open'] {
  animation: app-sheet-fade-in 0.28s ease;
}
.side-bottom.app-sheet-overlay[data-state='closed'] {
  animation: app-sheet-fade-out 0.28s ease;
}
.side-bottom.app-sheet[data-state='open'] {
  animation: app-sheet-up 0.28s cubic-bezier(0.32, 0.72, 0, 1);
}
.side-bottom.app-sheet[data-state='closed'] {
  animation: app-sheet-down 0.28s cubic-bezier(0.32, 0.72, 0, 1);
}
@keyframes app-sheet-in-right {
  from {
    transform: translateX(20px);
    opacity: 0.6;
  }
}
@keyframes app-sheet-fade-in {
  from {
    background: transparent;
  }
}
@keyframes app-sheet-fade-out {
  to {
    background: transparent;
  }
}
@keyframes app-sheet-up {
  from {
    transform: translateY(100%);
  }
}
@keyframes app-sheet-down {
  to {
    transform: translateY(100%);
  }
}
@media (prefers-reduced-motion: reduce) {
  .app-sheet-overlay,
  .app-sheet {
    animation: none !important;
  }
}
</style>
