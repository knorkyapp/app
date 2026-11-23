<script setup lang="ts">
import { ref } from 'vue'
import { ArrowUp, Square } from '@lucide/vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// The question box under the chat. Enter sends, Shift+Enter is a new line;
// while an answer is coming, the button stops it instead.
defineProps<{ busy: boolean }>()
const emit = defineEmits<{ send: [question: string]; stop: [] }>()

const draft = ref('')

function send(): void {
  const question = draft.value.trim()
  if (!question) return
  emit('send', question)
  draft.value = ''
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault()
    send()
  }
}
</script>

<template>
  <form class="composer" data-test="ai-chat-composer" @submit.prevent="send">
    <textarea
      v-model="draft"
      name="ai-chat-question"
      autocomplete="off"
      rows="2"
      data-test="ai-chat-input"
      :aria-label="$t('aiChat.ask')"
      :placeholder="$t('aiChat.placeholder')"
      @keydown="onKeydown"
    />
    <BaseButton
      v-if="busy"
      icon
      variant="secondary"
      data-test="ai-chat-stop"
      :title="$t('aiChat.stop')"
      :aria-label="$t('aiChat.stop')"
      @click="emit('stop')"
    >
      <Square :size="14" />
    </BaseButton>
    <BaseButton
      v-else
      icon
      type="submit"
      variant="primary"
      data-test="ai-chat-send"
      :disabled="!draft.trim()"
      :title="$t('aiChat.send')"
      :aria-label="$t('aiChat.send')"
    >
      <ArrowUp :size="14" />
    </BaseButton>
  </form>
</template>

<style scoped>
.composer {
  display: flex;
  align-items: flex-end;
  gap: var(--space-2);
}
.composer textarea {
  flex: 1 1 auto;
  min-width: 0;
  resize: vertical;
  min-height: 2.5em;
  max-height: 40vh;
}
</style>
