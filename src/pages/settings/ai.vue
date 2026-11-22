<script setup lang="ts">
import { onMounted } from 'vue'
import { isTauri } from '@/storage'
import { useAccountStore } from '@/stores/account'
import AiChatSettings from '@/components/settings/AiChatSettings.vue'
import AccountAiAssistant from '@/components/settings/AccountAiAssistant.vue'
import SignInFirst from '@/components/settings/SignInFirst.vue'

// Settings → Account → AI assistants: what Claude, or your own bot without a
// browser, needs to connect over MCP. Needs an account on a paid plan. On the
// desktop also the AI chat that builds the dashboard, with the user's own key.
const account = useAccountStore()
const desktop = isTauri()

onMounted(() => account.load())
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.nav.ai') }}</h2>
    <p class="muted intro">{{ $t('settings.aiIntro') }}</p>
    <AccountAiAssistant v-if="account.signedIn" />
    <SignInFirst v-else />
    <AiChatSettings v-if="desktop && account.signedIn" />
  </section>
</template>

<style scoped>
.intro {
  max-width: 620px;
  margin: 0;
}
</style>
