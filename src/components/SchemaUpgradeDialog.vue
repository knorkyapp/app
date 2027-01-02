<script setup lang="ts">
import { computed } from 'vue'
import { DialogTitle } from 'reka-ui'
import AppDialog from '@/components/ui/AppDialog.vue'
import { ALERT_LAYER } from '@/components/ui/layers'
import { useI18n } from 'vue-i18n'
import { useSchemaUpgradeStore } from '@/stores/schemaUpgrade'
import BaseButton from '@/components/ui/BaseButton.vue'

// In front of the app while the changes still waiting to upload go to the
// server, before the database here is rebuilt for a new schema. Nothing to
// click while it uploads. A failed upload asks: try again, or keep what is
// left in the not-saved list and rebuild now. It blocks the launch: neither
// Escape nor a click outside closes it (no `close` is wired), while Tab stays
// inside. Before all that the rebuild needs the server's word that this build
// is the current one; without a connection the same box says so.
const upgrade = useSchemaUpgradeStore()
const { t } = useI18n()
const hold = computed(() => upgrade.hold)
const keep = computed(() => t('sync.upgrade.keep'))
</script>

<template>
  <AppDialog
    v-if="upgrade.needsConnection"
    max-width="440px"
    :z-index="ALERT_LAYER"
    overlay-test="upgrade-overlay"
    data-test="upgrade-dialog"
  >
    <DialogTitle as="h2">{{ $t('sync.upgrade.connectTitle') }}</DialogTitle>
    <p>{{ $t('sync.upgrade.connectIntro') }}</p>
    <div class="actions">
      <BaseButton variant="primary" data-test="upgrade-connect" @click="upgrade.retryConnection()">
        {{ $t('sync.upgrade.retry') }}
      </BaseButton>
    </div>
  </AppDialog>
  <AppDialog
    v-else-if="hold"
    max-width="440px"
    :z-index="ALERT_LAYER"
    overlay-test="upgrade-overlay"
    data-test="upgrade-dialog"
  >
    <DialogTitle as="h2">{{ $t('sync.upgrade.title') }}</DialogTitle>
    <p>{{ $t('sync.upgrade.intro', hold.pending) }}</p>
    <p
      v-if="hold.uploading"
      class="progress"
      role="status"
      aria-live="polite"
      data-test="upgrade-progress"
    >
      {{ $t('sync.upgrade.uploading', hold.remaining) }}
    </p>
    <template v-else>
      <p class="error" role="alert" data-test="upgrade-error">
        {{ $t('sync.upgrade.failed', { message: hold.error }) }}
      </p>
      <p class="muted">
        {{ $t('sync.upgrade.failedHint', hold.remaining) }}
        {{ $t('sync.upgrade.keepHint', { keep }) }}
      </p>
      <div class="actions">
        <BaseButton variant="outline" data-test="upgrade-keep" @click="upgrade.answer('keep')">
          {{ keep }}
        </BaseButton>
        <BaseButton variant="primary" data-test="upgrade-retry" @click="upgrade.answer('retry')">
          {{ $t('sync.upgrade.retry') }}
        </BaseButton>
      </div>
    </template>
  </AppDialog>
</template>

<style scoped>
h2,
p {
  margin: 0;
}
.progress {
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}
.error {
  color: var(--danger);
  overflow-wrap: anywhere;
}
.actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
