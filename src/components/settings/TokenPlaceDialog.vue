<script setup lang="ts">
import { ref } from 'vue'
import { Cloud, Monitor } from '@lucide/vue'
import { DialogTitle } from 'reka-ui'
import AppDialog from '@/components/ui/AppDialog.vue'
import { ALERT_LAYER } from '@/components/ui/layers'
import type { KeyPlace } from '@/integrations/tokenVault'
import BaseButton from '@/components/ui/BaseButton.vue'

// Asked on the desktop while signed in, before a new token is stored: on this
// device only, or in the account, where every signed-in device and the web
// app can use it. Neither is preselected as "safer" — they answer different
// wishes — but this device comes first, as the place nothing leaves. Escape
// cancels; a click on the backdrop does not, as before.
const emit = defineEmits<{ choose: [place: KeyPlace]; cancel: [] }>()

const first = ref<InstanceType<typeof BaseButton> | null>(null)
</script>

<template>
  <AppDialog
    max-width="440px"
    :z-index="ALERT_LAYER"
    :backdrop-closes="false"
    :initial-focus="() => first"
    overlay-test="token-place-overlay"
    data-test="token-place-dialog"
    @close="emit('cancel')"
  >
    <DialogTitle as="h2">{{ $t('integrations.place.title') }}</DialogTitle>
    <p class="muted">{{ $t('integrations.place.intro') }}</p>

    <BaseButton
      ref="first"
      variant="plain"
      class="option"
      data-test="token-place-device"
      @click="emit('choose', 'device')"
    >
      <Monitor :size="18" class="icon" />
      <span class="text">
        <strong>{{ $t('integrations.place.device') }}</strong>
        <span class="muted">{{ $t('integrations.place.deviceDesc') }}</span>
      </span>
    </BaseButton>
    <BaseButton
      variant="plain"
      class="option"
      data-test="token-place-account"
      @click="emit('choose', 'account')"
    >
      <Cloud :size="18" class="icon" />
      <span class="text">
        <strong>{{ $t('integrations.place.account') }}</strong>
        <span class="muted">{{ $t('integrations.place.accountDesc') }}</span>
      </span>
    </BaseButton>

    <div class="actions">
      <BaseButton data-test="token-place-cancel" @click="emit('cancel')">
        {{ $t('common.cancel') }}
      </BaseButton>
    </div>
  </AppDialog>
</template>

<style scoped>
h2,
p {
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
