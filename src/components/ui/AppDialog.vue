<script setup lang="ts">
import { DialogContent, DialogOverlay, DialogRoot, DialogTitle, VisuallyHidden } from 'reka-ui'
import { useDialogFocus, type InitialFocus } from '@/composables/useDialogFocus'
import { useBackCloses } from '@/composables/useBackCloses'
import { MODAL_LAYER } from './layers'

// A modal dialog: the dark backdrop, the box, and the keyboard — Tab stays
// inside, Escape closes, the page behind does not scroll, and the focus goes
// back to where it was on closing. It is open for as long as it is mounted:
// the parent shows it with `v-if` and removes it on `close`.
//
// The dialog names itself for screen readers with a `DialogTitle` (from
// reka-ui) somewhere in the slot, or with `hidden-title` when it shows none.
// Attributes (`class`, `data-test`, ...) land on the dialog's box.
defineOptions({ inheritAttrs: false })

const props = withDefaults(
  defineProps<{
    /** The name screen readers announce, for a dialog without a visible title. */
    hiddenTitle?: string
    /** The slot holds a `DialogDescription`, which the dialog is described by. */
    hasDescription?: boolean
    /** The box's widest. */
    maxWidth?: string
    /** See ./layers.ts. */
    zIndex?: number
    /** `top`: the box hangs from near the top, for a dialog that grows downwards. */
    placement?: 'center' | 'top'
    /** No box: the slot draws its own. */
    bare?: boolean
    /** The page behind is blurred too, not only darkened. */
    blur?: boolean
    /** What takes the focus on opening; by default the first thing Tab reaches. */
    initialFocus?: InitialFocus
    /** `data-test` of the backdrop. */
    overlayTest?: string
    /** A click on the backdrop closes the dialog (Escape always does). Off for
     *  a dialog an accidental click would cost something: a key shown once. */
    backdropCloses?: boolean
    /** On a phone (up to 640 px wide) the box fills the whole screen. Only
     *  for a `bare` dialog, whose slot then fills it too. */
    fullOnPhone?: boolean
    /** The dialog has an address of its own (the settings): Back already
     *  leaves it, so it takes no history entry of its own. */
    ownAddress?: boolean
  }>(),
  {
    hiddenTitle: undefined,
    maxWidth: '420px',
    zIndex: MODAL_LAYER,
    placement: 'center',
    initialFocus: undefined,
    overlayTest: undefined,
    backdropCloses: true,
  },
)
const emit = defineEmits<{ close: [] }>()

// Back closes the dialog, as Escape does, and leaves the page under it
// (router/overlayHistory)
if (!props.ownAddress) useBackCloses(() => emit('close'))

const { onOpenAutoFocus, onCloseAutoFocus } = useDialogFocus(() => props.initialFocus)

function onOpenChange(open: boolean) {
  if (!open) emit('close')
}

// Only a click on the backdrop itself closes the dialog (below). A press
// anywhere else outside it — a toast, say — leaves it open, as before Reka.
function keepOpen(event: Event) {
  event.preventDefault()
}
</script>

<template>
  <DialogRoot :open="true" @update:open="onOpenChange">
    <DialogOverlay
      class="app-dialog-overlay"
      :class="[`place-${placement}`, { blurred: blur, 'full-on-phone': fullOnPhone }]"
      :style="{ zIndex }"
      :data-test="overlayTest"
      @click.self="backdropCloses && emit('close')"
    >
      <!-- Reka points aria-describedby at a DialogDescription; without one, at nothing -->
      <DialogContent
        v-bind="hasDescription ? $attrs : { ...$attrs, 'aria-describedby': undefined }"
        :class="bare ? 'app-dialog-bare' : 'app-dialog card stack'"
        :style="bare ? undefined : { maxWidth }"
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
.app-dialog-overlay {
  position: fixed;
  inset: 0;
  background: rgba(20, 28, 44, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
}
.app-dialog-overlay.blurred {
  backdrop-filter: blur(2px);
}
.app-dialog-overlay.place-top {
  align-items: flex-start;
  padding-top: 12vh;
}
/* positioned, so the hidden title is placed inside the box, not off the screen's edge */
.app-dialog {
  position: relative;
  width: calc(100% - var(--space-8));
  max-height: calc(100vh - var(--space-8));
  overflow-y: auto;
}
.app-dialog:focus {
  outline: none;
}
.app-dialog-bare {
  position: relative;
  max-width: 100%;
  outline: none;
}
@media (max-width: 640px) {
  .app-dialog-overlay.full-on-phone {
    align-items: stretch;
    padding: 0;
  }
  .full-on-phone > .app-dialog-bare {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100dvh;
  }
}
</style>
