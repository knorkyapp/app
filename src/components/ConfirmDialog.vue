<script setup lang="ts">
import { onMounted, ref } from 'vue'

const props = defineProps<{
  title: string
  message: string
  confirmLabel: string
  cancelLabel?: string
  /** For what cannot be undone: a red button, and the focus on Cancel, so
   *  an Enter pressed out of habit does not do it. */
  danger?: boolean
}>()
const emit = defineEmits<{ confirm: []; cancel: [] }>()

const okBtn = ref<HTMLButtonElement | null>(null)
const cancelBtn = ref<HTMLButtonElement | null>(null)
onMounted(() => (props.danger ? cancelBtn : okBtn).value?.focus())
</script>

<template>
  <div
    class="overlay"
    data-test="confirm-overlay"
    @click.self="emit('cancel')"
    @keyup.escape="emit('cancel')"
  >
    <div class="dialog card stack" role="dialog" aria-modal="true" data-test="confirm-dialog">
      <h2>{{ title }}</h2>
      <p class="muted">{{ message }}</p>
      <div class="actions">
        <button
          ref="cancelBtn"
          type="button"
          class="secondary"
          data-test="confirm-cancel"
          @click="emit('cancel')"
        >
          {{ cancelLabel ?? $t('common.cancel') }}
        </button>
        <button
          ref="okBtn"
          type="button"
          :class="{ 'danger-btn': danger }"
          data-test="confirm-ok"
          @click="emit('confirm')"
        >
          {{ confirmLabel }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(20, 28, 44, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  /* Above the app's dropdowns (90/91, see AppMenu / WorkspaceMenu /
     SavedViewMenu), not with the ordinary modals at 50. A confirmation is
     raised *from* something — often a menu item — and that something must not
     end up painted over it: the first click then lands on the menu's dismiss
     backdrop instead of the button, so the action takes two clicks. Only
     toasts (100) sit above this. */
  z-index: 95;
}
.dialog {
  max-width: 420px;
  width: calc(100% - var(--space-8));
}
.actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
}
</style>
