<script setup lang="ts">
import { computed } from 'vue'
import { useAccountStore } from '@/stores/account'
import { openExternalWindow } from '@/utils/openExternal'
import { ACCOUNT_CENTER_WINDOW, accountCenterUrl } from '@/auth/accountCenter'
import { isTauri } from '@/storage'
import SettingRow from '@/components/settings/SettingRow.vue'
import AccountPlanRow from '@/components/settings/AccountPlanRow.vue'

// Settings → Account while signed in: which server (only for an own server;
// the official service needs no address), the profile page there, checking
// the account again, and signing out. Sync has its own page.
const account = useAccountStore()

/** The web app deletes the account's data from the browser on sign-out;
 *  the desktop keeps it. */
const signOutDescKey = isTauri() ? 'settings.accountSignOutDesc' : 'settings.accountSignOutDescWeb'

/** Password, username and email are changed on the login server's own page. */
const profileUrl = computed(() => accountCenterUrl(account.effective.loginUrl))
</script>

<template>
  <p v-if="account.mode === 'self'" class="muted hint" data-test="sync-server">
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
  <AccountPlanRow />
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
</style>
