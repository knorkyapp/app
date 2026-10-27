<script setup lang="ts">
import { useAccountStore } from '@/stores/account'
import SyncFirstRunDialog from '@/components/SyncFirstRunDialog.vue'
import SyncPendingDialog from '@/components/SyncPendingDialog.vue'

// The questions signing in, turning sync on and signing out can raise. Both
// Settings → Account and Settings → Sync start those, so both mount this.
const account = useAccountStore()
</script>

<template>
  <SyncFirstRunDialog
    v-if="account.firstRun"
    :switched-from="account.firstRun.switchedFrom"
    :busy="account.busy"
    @choose="account.answerFirstRun($event)"
  />
  <SyncPendingDialog
    v-if="account.signOutPending !== null"
    action="signOut"
    :pending="account.signOutPending"
    :busy="account.busy"
    @proceed="account.signOut()"
    @force="account.signOut(true)"
    @cancel="account.cancelSignOut()"
  />
</template>
