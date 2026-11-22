<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import type { ChatEntry } from '@/ai/aiChatStore'

// The conversation, newest at the bottom. The model's answer is plain text
// (never HTML): it comes from an outside service. Under an answer, what it
// changed on the dashboard.
const props = defineProps<{ entries: readonly ChatEntry[]; busy: boolean }>()

const list = ref<HTMLElement | null>(null)

watch(
  () => [props.entries.length, props.busy],
  async () => {
    await nextTick()
    list.value?.lastElementChild?.scrollIntoView?.({ block: 'end' })
  },
)
</script>

<template>
  <ol ref="list" class="messages" data-test="ai-chat-messages">
    <li v-if="!entries.length" class="hint muted" data-test="ai-chat-empty">
      {{ $t('aiChat.empty') }}
    </li>
    <li
      v-for="entry in entries"
      :key="entry.id"
      class="message"
      :class="entry.role"
      :data-test="`ai-chat-${entry.role}`"
    >
      <span class="sr-only">{{ $t(`aiChat.role.${entry.role}`) }}</span>
      <p>{{ entry.role === 'error' ? $t(entry.text) : entry.text }}</p>
      <ul v-if="entry.changes.length" class="changes">
        <li v-for="change in entry.changes" :key="`${change.kind}-${change.id}`">
          {{ $t(`aiChat.change.${change.kind}`, { title: change.title }) }}
        </li>
      </ul>
    </li>
    <li v-if="busy" class="hint muted" data-test="ai-chat-thinking" aria-hidden="true">
      {{ $t('aiChat.thinking') }}
    </li>
  </ol>
</template>

<style scoped>
.messages {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.message p {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.message.user {
  align-self: flex-end;
  max-width: 85%;
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-lg);
  background: var(--surface-hover);
}
.message.error p {
  color: var(--danger);
}
.changes {
  margin: var(--space-1) 0 0;
  padding-left: var(--space-4);
  font-size: 0.9em;
  color: var(--text-muted);
}
.hint {
  font-size: 0.9em;
}
/* who spoke, for a screen reader; the bubbles show it by eye */
.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
</style>
