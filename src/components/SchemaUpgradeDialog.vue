<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSchemaUpgradeStore } from '@/stores/schemaUpgrade'

// In front of the app while the changes still waiting to upload go to the
// server, before the database here is rebuilt for a new schema. Nothing to
// click while it uploads. A failed upload asks: try again, or keep what is
// left in the not-saved list and rebuild now.
const upgrade = useSchemaUpgradeStore()
const { t } = useI18n()
const hold = computed(() => upgrade.hold)
const keep = computed(() => t('sync.upgrade.keep'))
</script>

<template>
  <div v-if="hold" class="overlay" data-test="upgrade-overlay">
    <div
      class="dialog card stack"
      role="dialog"
      aria-modal="true"
      aria-labelledby="upgrade-title"
      data-test="upgrade-dialog"
    >
      <h2 id="upgrade-title">{{ $t('sync.upgrade.title') }}</h2>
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
          <button
            type="button"
            class="outline"
            data-test="upgrade-keep"
            @click="upgrade.answer('keep')"
          >
            {{ keep }}
          </button>
          <button type="button" data-test="upgrade-retry" @click="upgrade.answer('retry')">
            {{ $t('sync.upgrade.retry') }}
          </button>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
/* The same overlay as SyncPendingDialog: above menus, below toasts. */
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
.dialog p {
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
