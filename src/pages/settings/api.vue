<script setup lang="ts">
import { onMounted } from 'vue'
import { useAccountStore } from '@/stores/account'
import AccountAiAssistant from '@/components/settings/AccountAiAssistant.vue'
import AccountApiKeys from '@/components/settings/AccountApiKeys.vue'
import SignInFirst from '@/components/settings/SignInFirst.vue'

// Settings → Account → AI & API: connecting an AI assistant, and the keys
// scripts call the REST API with. Both need an account on a paid plan.
const account = useAccountStore()

onMounted(() => account.load())
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.nav.api') }}</h2>
    <p class="muted intro">{{ $t('settings.apiIntro') }}</p>
    <template v-if="account.signedIn">
      <AccountAiAssistant />
      <AccountApiKeys />
    </template>
    <SignInFirst v-else />
  </section>
</template>

<style scoped>
.intro {
  max-width: 620px;
  margin: 0;
}
</style>
