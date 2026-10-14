<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { Cloud, Monitor } from '@lucide/vue'
import type { KeyPlace } from '@/integrations/tokenVault'

// Asked on the desktop while signed in, before a new token is stored: on this
// device only, or in the account, where every signed-in device and the web
// app can use it. Neither is preselected as "safer" — they answer different
// wishes — but this device comes first, as the place nothing leaves.
const emit = defineEmits<{ choose: [place: KeyPlace]; cancel: [] }>()

const first = ref<HTMLButtonElement | null>(null)
onMounted(() => first.value?.focus())
</script>

<template>
  <div class="overlay" data-test="token-place-overlay" @keyup.escape="emit('cancel')">
    <div
      class="dialog card stack"
      role="dialog"
      aria-modal="true"
      aria-labelledby="token-place-title"
      data-test="token-place-dialog"
    >
      <h2 id="token-place-title">{{ $t('integrations.place.title') }}</h2>
      <p class="muted">{{ $t('integrations.place.intro') }}</p>

      <button
        ref="first"
        type="button"
        class="option"
        data-test="token-place-device"
        @click="emit('choose', 'device')"
      >
        <Monitor :size="18" class="icon" />
        <span class="text">
          <strong>{{ $t('integrations.place.device') }}</strong>
          <span class="muted">{{ $t('integrations.place.deviceDesc') }}</span>
        </span>
      </button>
      <button
        type="button"
        class="option"
        data-test="token-place-account"
        @click="emit('choose', 'account')"
      >
        <Cloud :size="18" class="icon" />
        <span class="text">
          <strong>{{ $t('integrations.place.account') }}</strong>
          <span class="muted">{{ $t('integrations.place.accountDesc') }}</span>
        </span>
      </button>

      <div class="actions">
        <button
          type="button"
          class="secondary"
          data-test="token-place-cancel"
          @click="emit('cancel')"
        >
          {{ $t('common.cancel') }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* The same overlay as ConfirmDialog: above menus, below toasts. */
.overlay {
  position: fixed;
  inset: 0;
  background: rgba(20, 28, 44, 0.45);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 95;
}
.dialog {
  max-width: 440px;
  width: calc(100% - var(--space-8));
}
.dialog h2,
.dialog p {
  margin: 0;
}
/* A whole choice per button: the label says where, the line under it what
   that means — neither works without the other. */
.option {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  padding: var(--space-3);
  text-align: left;
  background: var(--surface);
  color: var(--text);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
}
.option:hover,
.option:focus-visible {
  filter: none;
  border-color: var(--primary);
}
.icon {
  flex: none;
  margin-top: 2px;
  color: var(--text-muted);
}
.text {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: 0.85rem;
}
.actions {
  display: flex;
  justify-content: flex-end;
}
</style>
