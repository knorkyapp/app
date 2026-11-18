<script setup lang="ts">
import { ref } from 'vue'
import { MessageSquare } from '@lucide/vue'
import FeedbackDialog from '@/components/FeedbackDialog.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// "Send feedback", just above the account at the foot of the sidebar. Open to
// everyone, signed in or not; the dialog says what goes with the message.
defineProps<{ collapsed: boolean }>()

const open = ref(false)
</script>

<template>
  <BaseButton
    variant="plain"
    class="feedback"
    :class="{ collapsed }"
    :title="$t('feedback.open')"
    :aria-label="collapsed ? $t('feedback.open') : undefined"
    data-test="sidebar-feedback"
    @click="open = true"
  >
    <MessageSquare :size="16" />
    <span v-if="!collapsed" class="label">{{ $t('feedback.open') }}</span>
  </BaseButton>
  <Teleport to="body">
    <FeedbackDialog v-if="open" @close="open = false" />
  </Teleport>
</template>

<style scoped>
.feedback {
  margin-top: auto; /* the foot of the sidebar, with the account under it */
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border: none;
  border-radius: var(--radius);
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  text-align: left;
  cursor: pointer;
  min-width: 0;
}
.feedback:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.feedback.collapsed {
  justify-content: center;
  padding: var(--space-2);
}
.label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 0.85rem;
}
</style>
