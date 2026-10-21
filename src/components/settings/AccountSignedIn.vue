<script setup lang="ts">
import { computed } from 'vue'
import { useAccountStore } from '@/stores/account'
import { useSyncStore } from '@/stores/sync'
import { useUiStore } from '@/stores/ui'
import { useSyncStatusLabel } from '@/composables/useSyncStatusLabel'
import { needsResync } from '@/utils/syncErrors'
import { openExternalWindow } from '@/utils/openExternal'
import { ACCOUNT_CENTER_WINDOW, accountCenterUrl } from '@/auth/accountCenter'
import { isTauri } from '@/storage'
import SettingRow from '@/components/settings/SettingRow.vue'
import SyncRejections from '@/components/SyncRejections.vue'
import SyncStatusDot from '@/components/SyncStatusDot.vue'

// Settings → Account while signed in: which server, the profile page there,
// the sync status and its controls, and signing out.
const account = useAccountStore()
const sync = useSyncStore()
const ui = useUiStore()
const syncLabel = useSyncStatusLabel()
/** Sync is on for this device (a status arrived and it is not `off`). */
const syncOn = computed(() => syncLabel.value !== null && !syncLabel.value.off)

/** The web app deletes the account's data from the browser on sign-out;
 *  the desktop keeps it. */
const signOutDescKey = isTauri() ? 'settings.accountSignOutDesc' : 'settings.accountSignOutDescWeb'

/** Password, username and email are changed on the login server's own page. */
const profileUrl = computed(() => accountCenterUrl(account.effective.loginUrl))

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
  <p class="muted hint" data-test="sync-server">
    {{ $t('settings.accountVia', { server: account.effective.loginUrl }) }}
  </p>
  <SettingRow
    v-if="profileUrl"
    id="account-profile"
    label-key="settings.accountProfile"
    desc-key="settings.accountProfileDesc"
    as="div"
  >
    <button
      type="button"
      data-test="account-profile"
      @click="openExternalWindow(profileUrl, ACCOUNT_CENTER_WINDOW)"
    >
      {{ $t('settings.accountProfileOpen') }}
    </button>
  </SettingRow>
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
  <SettingRow id="sync-check" label-key="settings.accountCheck" as="div">
    <button
      type="button"
      data-test="sync-check"
      :disabled="account.busy"
      @click="account.refresh()"
    >
      {{ $t('settings.accountCheck') }}
    </button>
  </SettingRow>
  <SettingRow
    id="sync-sign-out"
    label-key="settings.accountSignOut"
    :desc-key="signOutDescKey"
    as="div"
  >
    <button
      type="button"
      data-test="sync-sign-out"
      :disabled="account.busy"
      @click="account.signOut()"
    >
      {{ $t('settings.accountSignOut') }}
    </button>
  </SettingRow>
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
