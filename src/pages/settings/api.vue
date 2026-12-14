<script setup lang="ts">
import { onMounted } from 'vue'
import { useAccountStore } from '@/stores/account'
import AccountApiKeys from '@/components/settings/AccountApiKeys.vue'
import SignInFirst from '@/components/settings/SignInFirst.vue'

// Settings → Account → API keys: the keys scripts call the REST API with.
// Needs an account whose plan includes the `api` feature. Connecting an AI assistant is its own
// page (ai.vue): a key is a lasting password for a script, an AI client
// signs in for a short time, and the two are separate ways in.
const account = useAccountStore()

onMounted(() => account.load())
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.nav.api') }}</h2>
    <p class="muted intro">{{ $t('settings.apiIntro') }}</p>
    <AccountApiKeys v-if="account.signedIn" />
    <SignInFirst v-else />
  </section>
</template>

<style scoped>
.intro {
  max-width: 620px;
  margin: 0;
}
</style>
