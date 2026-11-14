<script setup lang="ts">
import { onMounted } from 'vue'
import { useAccountStore } from '@/stores/account'
import AccountAiAssistant from '@/components/settings/AccountAiAssistant.vue'
import SignInFirst from '@/components/settings/SignInFirst.vue'

// Settings → Account → AI assistants: what Claude, or your own bot without a
// browser, needs to connect over MCP. Needs an account on a paid plan.
const account = useAccountStore()

onMounted(() => account.load())
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.nav.ai') }}</h2>
    <p class="muted intro">{{ $t('settings.aiIntro') }}</p>
    <AccountAiAssistant v-if="account.signedIn" />
    <SignInFirst v-else />
  </section>
</template>

<style scoped>
.intro {
  max-width: 620px;
  margin: 0;
}
</style>
