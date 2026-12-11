<script setup lang="ts">
import { onMounted } from 'vue'
import { useAccountStore } from '@/stores/account'
import AiChatSettings from '@/components/settings/AiChatSettings.vue'
import SignInFirst from '@/components/settings/SignInFirst.vue'

// Settings → AI → AI chat: the chat that builds the dashboard, with the
// user's own key. Needs an account on a paid plan.
const account = useAccountStore()

onMounted(() => account.load())
</script>

<template>
  <section class="section stack">
    <h2>{{ $t('settings.nav.aiChat') }}</h2>
    <AiChatSettings v-if="account.signedIn" />
    <SignInFirst v-else />
  </section>
</template>
