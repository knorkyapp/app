<script setup lang="ts">
import {
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogOverlay,
  AlertDialogRoot,
  AlertDialogTitle,
} from 'reka-ui'
import { useDialogFocus, type InitialFocus } from '@/composables/useDialogFocus'
import { useBackCloses } from '@/composables/useBackCloses'
import { ALERT_LAYER } from './layers'

// A question the user must answer before going on: a title, a line of text,
// and the answers in the `actions` slot. Like AppDialog it is open while
// mounted, keeps Tab inside, and gives the focus back on closing; Escape and a
// click on the backdrop answer "cancel". It sits above the app's dropdowns
// (see ./layers.ts). Attributes land on the dialog's box.
defineOptions({ inheritAttrs: false })

const props = withDefaults(
  defineProps<{
    title: string
    description?: string
    maxWidth?: string
    zIndex?: number
    /** What takes the focus on opening: the safe answer. Without it, the first
     *  answer in the slot. */
    initialFocus?: InitialFocus
    /** `data-test` of the backdrop. */
    overlayTest?: string
  }>(),
  {
    description: undefined,
    maxWidth: '420px',
    zIndex: ALERT_LAYER,
    initialFocus: undefined,
    overlayTest: undefined,
  },
)
const emit = defineEmits<{ cancel: [] }>()

// Back answers "cancel", as Escape does, and leaves the page under it
useBackCloses(() => emit('cancel'))

const { onOpenAutoFocus, onCloseAutoFocus } = useDialogFocus(() => props.initialFocus)

function onOpenChange(open: boolean) {
  if (!open) emit('cancel')
}
</script>

<template>
  <AlertDialogRoot :open="true" @update:open="onOpenChange">
    <AlertDialogOverlay
      class="app-alert-overlay"
      :style="{ zIndex }"
      :data-test="overlayTest"
      @click.self="emit('cancel')"
    >
      <AlertDialogContent
        v-bind="description ? $attrs : { ...$attrs, 'aria-describedby': undefined }"
        class="app-alert card stack"
        :style="{ maxWidth }"
        aria-modal="true"
        @open-auto-focus="onOpenAutoFocus"
        @close-auto-focus="onCloseAutoFocus"
      >
        <AlertDialogTitle as="h2">{{ title }}</AlertDialogTitle>
        <AlertDialogDescription v-if="description" as="p" class="muted">
          {{ description }}
        </AlertDialogDescription>
        <slot />
        <div class="actions">
          <slot name="actions" />
        </div>
      </AlertDialogContent>
    </AlertDialogOverlay>
  </AlertDialogRoot>
</template>

<style scoped>
.app-alert-overlay {
  position: fixed;
  inset: 0;
  background: rgba(20, 28, 44, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
}
.app-alert {
  width: calc(100% - var(--space-8));
  max-height: calc(100vh - var(--space-8));
  overflow-y: auto;
}
.app-alert:focus {
  outline: none;
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
}
</style>
