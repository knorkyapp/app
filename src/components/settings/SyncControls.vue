<script setup lang="ts">
import { computed } from 'vue'
import { useAccountStore } from '@/stores/account'
import { useSyncStore } from '@/stores/sync'
import { useUiStore } from '@/stores/ui'
import { useSyncStatusLabel } from '@/composables/useSyncStatusLabel'
import { needsResync } from '@/utils/syncErrors'
import SettingRow from '@/components/settings/SettingRow.vue'
import SyncRejections from '@/components/SyncRejections.vue'
import SyncStatusDot from '@/components/SyncStatusDot.vue'

// Settings → Sync while signed in: the status and its details, turning sync
// on, a resync from the server, and the changes the server refused.
const account = useAccountStore()
const sync = useSyncStore()
const ui = useUiStore()
const syncLabel = useSyncStatusLabel()
/** Sync is on for this device (a status arrived and it is not `off`). */
const syncOn = computed(() => syncLabel.value !== null && !syncLabel.value.off)

/** What the status line adds under the label: a translated reason when only
 *  a resync can help, otherwise Rust's own message for a state that needs
 *  the user (it names the actual error). */
const syncDetail = computed(() => {
  const message = sync.status?.message ?? null
  if (message === null) return null
  if (needsResync(message)) return { translated: true, text: 'sync.resyncNeeded' }
  return syncLabel.value?.tone === 'alert' ? { translated: false, text: message } : null
})
</script>

<template>
  <div class="sync-status" data-test="sync-status-line">
    <template v-if="syncOn && syncLabel">
      <p class="sync-label" :class="syncLabel.tone">
        <SyncStatusDot :tone="syncLabel.tone" />{{ syncLabel.text }}
      </p>
      <p v-if="syncDetail" class="muted hint">
        {{ syncDetail.translated ? $t(syncDetail.text) : syncDetail.text }}
      </p>
      <p>
        <button
          type="button"
          class="secondary"
          data-test="sync-open-details"
          @click="ui.openSyncPanel()"
        >
          {{ $t('syncPanel.open') }}
        </button>
      </p>
    </template>
    <template v-else>
      <p class="sync-label">{{ $t('sync.off') }}</p>
      <p class="muted hint">{{ $t('sync.turnOnDesc') }}</p>
      <p class="primary-action">
        <button
          type="button"
          data-test="sync-turn-on"
          :disabled="account.busy"
          @click="account.turnOnSync()"
        >
          {{ $t('sync.turnOn') }}
        </button>
      </p>
    </template>
  </div>
  <SettingRow
    v-if="syncOn"
    id="sync-resync"
    label-key="sync.resyncFromServer"
    desc-key="sync.resyncFromServerDesc"
    as="div"
  >
    <button
      type="button"
      class="secondary"
      data-test="sync-resync"
      :disabled="sync.resyncBusy"
      @click="sync.resync()"
    >
      {{ $t('sync.resyncFromServer') }}
    </button>
  </SettingRow>
  <p v-if="sync.resyncError" class="error" data-test="sync-resync-error">
    {{ sync.resyncError }}
  </p>
  <SyncRejections />
</template>

<style scoped>
.hint {
  max-width: 620px;
  margin: 0;
  font-size: 0.85rem;
}
.error {
  margin: 0;
  max-width: 620px;
  color: var(--danger, crimson);
}
.sync-status p {
  margin: 0;
}
.sync-status .primary-action {
  margin-top: var(--space-2);
}
.sync-label {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  font-weight: 500;
}
.sync-label.alert {
  color: var(--danger);
}
</style>
