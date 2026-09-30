<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useAccountStore } from '@/stores/account'
import { useSyncStore } from '@/stores/sync'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStatusLabel } from '@/composables/useSyncStatusLabel'
import { formatRelativeTime } from '@/utils/datetime'
import SyncPendingDialog from '@/components/SyncPendingDialog.vue'
import SyncStatusDot from '@/components/SyncStatusDot.vue'

/**
 * Sync in the status bar, whenever signed in: a dot and one short label
 * (*Sync is off* too, linking to where it is turned on), the refused changes
 * when there are any, and *Resync from the server* when stuck.
 *
 * The one place the resync's pending question is shown: the status bar is
 * always there, and the resync flow is the sync store's, shared with
 * Settings → Account — one dialog, one resync.
 */
const account = useAccountStore()
const sync = useSyncStore()
const settings = useSettingsStore()
const { t } = useI18n()
const label = useSyncStatusLabel()

const visible = computed(() => account.signedIn && label.value !== null)
const stuck = computed(() => sync.status?.state === 'stuck')
const rejections = computed(() => sync.status?.rejections ?? 0)

// Read on hover rather than ticking: "5 minutes ago" only has to be right
// when somebody looks at it.
const hoveredAt = ref(Date.now())
const title = computed(() => {
  const at = sync.status?.lastSyncedAt
  if (!at || label.value?.tone !== 'ok') return t('sync.openSettings')
  const when = formatRelativeTime(at, settings.locale, new Date(hoveredAt.value))
  return t('sync.syncedAt', { when })
})
</script>

<template>
  <span v-if="visible && label" class="sync" data-test="sync-indicator">
    <RouterLink
      to="/settings/account"
      class="sb-item sync-label"
      :class="label.tone"
      :title="title"
      data-test="sync-label"
      @mouseenter="hoveredAt = Date.now()"
    >
      <SyncStatusDot :tone="label.tone" />{{ label.text }}
    </RouterLink>
    <button
      v-if="stuck"
      type="button"
      class="sb-item sync-action"
      data-test="sync-resync"
      :disabled="sync.resyncBusy"
      @click="sync.resync()"
    >
      {{ $t('sync.resyncFromServer') }}
    </button>
    <RouterLink
      v-if="rejections > 0"
      to="/settings/account#sync-rejections"
      class="sb-item sync-rejections"
      data-test="sync-rejections"
    >
      {{ $t('sync.notSaved', rejections) }}
    </RouterLink>

    <SyncPendingDialog
      v-if="sync.resyncPending !== null"
      action="resync"
      :pending="sync.resyncPending"
      :busy="sync.resyncBusy"
      @proceed="sync.resync(false)"
      @force="sync.resync(true)"
      @cancel="sync.cancelResync()"
    />
  </span>
</template>

<style scoped>
.sync {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}
/* The status bar's own item box (StatusBar.vue's .sb-item), restated because
   scoped styles do not reach across components. */
.sb-item {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  height: 20px;
  line-height: 1;
  padding: 0 var(--space-1);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 0.78rem;
  font-weight: 500;
  text-decoration: none;
  white-space: nowrap;
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.sb-item:hover:not(:disabled) {
  background: var(--surface-hover);
  color: var(--text);
  filter: none;
}
.sync-label.alert {
  color: var(--danger);
}
.sync-action {
  color: var(--primary);
  font-weight: 600;
}
.sync-rejections {
  color: var(--danger);
}
</style>
