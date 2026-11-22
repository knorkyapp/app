<script setup lang="ts">
import { watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Trash2 } from '@lucide/vue'
import { announce } from '@/a11y/announcer'
import { useAiChatStore } from '@/ai/aiChatStore'
import { useAiChatAvailability } from '@/composables/useAiChatAvailability'
import { useAiChatContext } from '@/composables/useAiChatContext'
import BaseButton from '@/components/ui/BaseButton.vue'
import AiChatComposer from './AiChatComposer.vue'
import AiChatGate from './AiChatGate.vue'
import AiChatMessages from './AiChatMessages.vue'

// The AI chat in the right side panel: the user asks, the model builds the
// dashboard's widgets with their own key. Shows why not, where it cannot.
const { t } = useI18n()
const chat = useAiChatStore()
const { state } = useAiChatAvailability()
const context = useAiChatContext()

function send(question: string): void {
  void chat.send(question, context())
}

// an answer arrives out of sight of a screen reader's focus
watch(
  () => chat.busy,
  (busy, was) => {
    if (was && !busy) announce(t('aiChat.answered'))
  },
)
</script>

<template>
  <AiChatGate v-if="state !== 'ready'" :state="state" />
  <div v-else class="ai-chat" data-test="ai-chat">
    <div class="ai-chat-tools">
      <RouterLink to="/dashboard" data-test="ai-chat-open-dashboard">
        {{ $t('aiChat.openDashboard') }}
      </RouterLink>
      <BaseButton
        v-if="chat.entries.length"
        variant="ghost"
        size="sm"
        icon
        data-test="ai-chat-clear"
        :title="$t('aiChat.clear')"
        :aria-label="$t('aiChat.clear')"
        @click="chat.clear()"
      >
        <Trash2 :size="14" />
      </BaseButton>
    </div>
    <AiChatMessages class="ai-chat-list" :entries="chat.entries" :busy="chat.busy" />
    <AiChatComposer :busy="chat.busy" @send="send" @stop="chat.stop()" />
  </div>
</template>

<style scoped>
.ai-chat {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-height: 100%;
}
.ai-chat-tools {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}
.ai-chat-list {
  flex: 1 1 auto;
}
</style>
