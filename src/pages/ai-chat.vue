<script setup lang="ts">
import AiChatPanel from '@/components/ai/AiChatPanel.vue'

// The AI chat at the content's full width: where the side panel's
// "full screen" button goes.
</script>

<template>
  <div class="page stack ai-chat-page">
    <h1>{{ $t('aiChat.title') }}</h1>
    <AiChatPanel />
  </div>
</template>

<style scoped>
.ai-chat-page {
  max-width: 760px;
}
</style>
