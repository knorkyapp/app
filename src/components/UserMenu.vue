<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { CircleUser } from '@lucide/vue'
import { useAccountStore } from '@/stores/account'
import { useToastsStore } from '@/stores/toasts'
import { openExternalWindow } from '@/utils/openExternal'
import { ACCOUNT_CENTER_WINDOW, accountCenterUrl } from '@/auth/accountCenter'
import SyncPendingDialog from '@/components/SyncPendingDialog.vue'

// The phone's title bar, signed in: a user icon in place of the settings one,
// opening the profile page (on the login server), Settings and Sign out. Signing out can be refused while changes wait
// to upload, so the same guard as Settings → Account comes with it.
const router = useRouter()
const { t } = useI18n()
const account = useAccountStore()
const toasts = useToastsStore()
const open = ref(false)
/** Password, username and email are changed on the login server's own page. */
const profileUrl = computed(() => accountCenterUrl(account.effective.loginUrl))

function close() {
  open.value = false
}
function goProfile(url: string) {
  close()
  void openExternalWindow(url, ACCOUNT_CENTER_WINDOW)
}
function goSettings() {
  close()
  router.push('/settings')
}
async function signOut(force = false) {
  close()
  await account.signOut(force)
  if (!account.error) return
  // Settings → Account shows the error inline; out here, a toast says it.
  toasts.show({ message: t('nav.signOutFailed', { error: account.error }) })
  account.dismissError()
}
</script>

<template>
  <div class="user-menu" @keydown.escape="close">
    <button
      class="tb-icon-btn"
      data-test="user-menu"
      :title="$t('nav.accountMenu')"
      :aria-label="$t('nav.accountMenu')"
      aria-haspopup="menu"
      :aria-expanded="open"
      @click="open = !open"
    >
      <CircleUser :size="20" />
    </button>

    <div v-if="open" class="backdrop" @click="close" />
    <ul v-if="open" class="dropdown" role="menu" data-test="user-menu-list">
      <li class="who" data-test="user-menu-who">{{ account.label }}</li>
      <li class="sep" role="separator" />
      <li v-if="profileUrl">
        <button
          class="item"
          role="menuitem"
          data-test="user-menu-profile"
          @click="goProfile(profileUrl)"
        >
          {{ $t('settings.accountProfile') }}
        </button>
      </li>
      <li>
        <button class="item" role="menuitem" data-test="user-menu-settings" @click="goSettings">
          {{ $t('nav.settings') }}
        </button>
      </li>
      <li>
        <button
          class="item danger"
          role="menuitem"
          data-test="user-menu-sign-out"
          :disabled="account.busy"
          @click="signOut()"
        >
          {{ $t('settings.accountSignOut') }}
        </button>
      </li>
    </ul>

    <SyncPendingDialog
      v-if="account.signOutPending !== null"
      action="signOut"
      :pending="account.signOutPending"
      :busy="account.busy"
      @proceed="signOut()"
      @force="signOut(true)"
      @cancel="account.cancelSignOut()"
    />
  </div>
</template>

<style scoped>
.user-menu {
  position: relative;
}
/* the title bar's round icon button (TitleBar's .tb-icon-btn is scoped there) */
.tb-icon-btn {
  width: 34px;
  height: 34px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}
.tb-icon-btn[aria-expanded='true'] {
  background: var(--surface-hover);
  color: var(--text);
}
.backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
}
/* hangs from the bar's right edge, so it never runs off a narrow screen */
.dropdown {
  position: absolute;
  top: calc(100% + var(--space-1));
  right: 0;
  z-index: 91;
  min-width: 200px;
  max-width: calc(100vw - 2 * var(--space-2));
  margin: 0;
  padding: var(--space-1);
  list-style: none;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  box-shadow: 0 8px 24px rgba(20, 30, 50, 0.18);
}
.who {
  padding: var(--space-2) var(--space-3);
  font-size: 0.8rem;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.item {
  display: block;
  width: 100%;
  padding: var(--space-2) var(--space-3);
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.item:hover:not(:disabled) {
  background: var(--surface-hover);
}
.item:disabled {
  opacity: 0.5;
  cursor: default;
}
.item.danger {
  color: var(--danger);
}
.item.danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--danger) 14%, transparent);
}
.sep {
  height: 1px;
  margin: var(--space-1) 0;
  background: var(--border);
}
</style>
