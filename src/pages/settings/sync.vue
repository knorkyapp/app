<script setup lang="ts">
import { onMounted } from 'vue'
import { useAccountStore } from '@/stores/account'
import AccountDialogs from '@/components/settings/AccountDialogs.vue'
import SignInFirst from '@/components/settings/SignInFirst.vue'
import SyncControls from '@/components/settings/SyncControls.vue'

// Settings → Account → Sync: whether this device syncs, and the controls for
// when it does not go as it should.
const account = useAccountStore()

onMounted(() => account.load())
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.nav.sync') }}</h2>
    <p class="muted intro">{{ $t('settings.syncIntro') }}</p>
    <SyncControls v-if="account.signedIn" />
    <SignInFirst v-else />
    <AccountDialogs />
  </section>
</template>

<style scoped>
.intro {
  max-width: 620px;
  margin: 0;
}
</style>
