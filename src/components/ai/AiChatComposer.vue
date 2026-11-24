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
/* One rounded field, the button inside it at the bottom right, like the
   message boxes people know. It stays at the panel's foot while the
   messages scroll under it, and grows with the question up to a limit. */
.composer {
  position: sticky;
  bottom: 0;
  display: flex;
  align-items: flex-end;
  gap: var(--space-2);
  padding: var(--space-2);
  padding-left: var(--space-3);
  border: 1px solid var(--border);
  border-radius: var(--radius-lg);
  background: var(--surface);
  box-shadow: 0 -6px 12px -10px rgb(0 0 0 / 0.25);
  transition: border-color 0.12s ease;
}
.composer:focus-within {
  border-color: var(--primary);
  box-shadow: 0 0 0 3px var(--primary-soft);
}
.composer textarea {
  flex: 1 1 auto;
  min-width: 0;
  min-height: 2.6em;
  max-height: 40vh;
  padding: var(--space-1) 0;
  border: none;
  border-radius: 0;
  background: transparent;
  color: var(--text);
  font: inherit;
  line-height: 1.4;
  resize: none;
  field-sizing: content;
}
.composer textarea:focus,
.composer textarea:focus-visible {
  outline: none;
  box-shadow: none;
}
.composer textarea::placeholder {
  color: var(--text-muted);
}
/* the button keeps its size however tall the question grows */
.composer :deep(button) {
  flex: none;
  border-radius: 999px;
}
</style>
