<script setup lang="ts">
import type { AiChatState } from '@/composables/useAiChatAvailability'

// What the chat panel says instead of a chat: why it cannot open here, and
// where to change that.
defineProps<{ state: Exclude<AiChatState, 'ready'> }>()
</script>

<template>
  <div class="gate stack" data-test="ai-chat-gate" :data-state="state">
    <p>{{ $t(`aiChat.gate.${state}`) }}</p>
    <RouterLink v-if="state === 'off'" to="/settings/ai-chat" data-test="ai-chat-gate-settings">
      {{ $t('aiChat.gate.openSettings') }}
    </RouterLink>
  </div>
</template>

<style scoped>
.gate p {
  margin: 0;
}
</style>
