<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { CloudAlert, CloudCheck, CloudOff, CloudUpload, RefreshCw } from '@lucide/vue'
import { useAccountStore } from '@/stores/account'
import { useSyncStore } from '@/stores/sync'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStatusLabel } from '@/composables/useSyncStatusLabel'
import { formatRelativeTime } from '@/utils/datetime'
import SyncPendingDialog from '@/components/SyncPendingDialog.vue'

/**
 * Sync in the status bar, whenever signed in: one icon for the status, its
 * words in the tooltip and for screen readers (*Sync is off* too, linking to
 * where it is turned on), the refused changes when there are any, and
 * *Resync from the server* when stuck. Those two stay words: they are what
 * the user acts on.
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

/** The icon says the tone; waiting changes and being offline get their own. */
const icon = computed(() => {
  const state = sync.status?.state
  switch (label.value?.tone) {
    case 'ok':
      return CloudCheck
    case 'busy':
      return RefreshCw
    case 'alert':
      return CloudAlert
    default:
      return state === 'online' ? CloudUpload : CloudOff
  }
})

// Read on hover rather than ticking: "5 minutes ago" only has to be right
// when somebody looks at it.
const hoveredAt = ref(Date.now())
const title = computed(() => {
  const at = sync.status?.lastSyncedAt
  if (!at || label.value?.tone !== 'ok') return label.value?.text ?? ''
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
      :aria-label="label.text"
      data-test="sync-label"
      @mouseenter="hoveredAt = Date.now()"
    >
      <component :is="icon" :size="14" :class="{ spin: label.tone === 'busy' }" />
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
.sync-label.busy {
  color: var(--primary);
}
.sync-label.alert {
  color: var(--danger);
}
.spin {
  animation: sync-spin 1s linear infinite;
}
@keyframes sync-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .spin {
    animation: none;
  }
}
.sync-action {
  color: var(--primary);
  font-weight: 600;
}
.sync-rejections {
  color: var(--danger);
}
</style>
