<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from 'reka-ui'
import { CircleUser } from '@lucide/vue'
import { useAccountStore } from '@/stores/account'
import { useToastsStore } from '@/stores/toasts'
import { openExternal } from '@/utils/openExternal'
import { accountCenterUrl } from '@/auth/accountCenter'
import SyncPendingDialog from '@/components/SyncPendingDialog.vue'
import AppDropdownContent from '@/components/ui/AppDropdownContent.vue'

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

function goProfile(url: string) {
  // a full tab: Logto's side menu (email, password) folds away in a narrow window
  void openExternal(url)
}
function goSettings() {
  void router.push('/settings')
}
async function signOut(force = false) {
  await account.signOut(force)
  if (!account.error) return
  // Settings → Account shows the error inline; out here, a toast says it.
  toasts.show({ message: t('nav.signOutFailed', { error: account.error }) })
  account.dismissError()
}
</script>

<template>
  <div class="user-menu">
    <DropdownMenuRoot v-model:open="open">
      <DropdownMenuTrigger
        class="tb-icon-btn"
        data-test="user-menu"
        :title="$t('nav.accountMenu')"
        :aria-label="$t('nav.accountMenu')"
      >
        <CircleUser :size="20" />
      </DropdownMenuTrigger>
      <!-- hangs from the bar's right edge, so it never runs off a narrow screen -->
      <AppDropdownContent align="end" class="user-menu-list" data-test="user-menu-list">
        <DropdownMenuLabel class="who" data-test="user-menu-who">{{
          account.label
        }}</DropdownMenuLabel>
        <DropdownMenuSeparator class="app-menu-sep" />
        <DropdownMenuItem
          v-if="profileUrl"
          class="app-menu-item"
          data-test="user-menu-profile"
          @select="goProfile(profileUrl)"
        >
          {{ $t('settings.accountProfile') }}
        </DropdownMenuItem>
        <DropdownMenuItem class="app-menu-item" data-test="user-menu-settings" @select="goSettings">
          {{ $t('nav.settings') }}
        </DropdownMenuItem>
        <DropdownMenuItem
          class="app-menu-item danger"
          data-test="user-menu-sign-out"
          :disabled="account.busy"
          @select="signOut()"
        >
          {{ $t('settings.accountSignOut') }}
        </DropdownMenuItem>
      </AppDropdownContent>
    </DropdownMenuRoot>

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
</style>

<style>
.app-menu.user-menu-list {
  min-width: 200px;
}
.user-menu-list .who {
  padding: var(--space-2) var(--space-3);
  font-size: 0.8rem;
  color: var(--text-muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
