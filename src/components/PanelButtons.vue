<script setup lang="ts">
import { CalendarCheck, CircleDot, SlidersHorizontal, Sparkles, StickyNote } from '@lucide/vue'
import {
  AI_CHAT_PANEL_ID,
  DAY_REVIEW_PANEL_ID,
  ISSUES_PANEL_ID,
  NOTES_PANEL_ID,
  REPORT_PANEL_ID,
} from '@/panels/registry'
import { useAiChatAvailability } from '@/composables/useAiChatAvailability'
import { usePanelToggle } from '@/composables/usePanelToggle'
import BaseButton from '@/components/ui/BaseButton.vue'

// The buttons that open the side panels, stacked in the right rail on a wide
// screen; a phone has them in the status bar's "more" menu (StatusBarMore).
// They work in the browser too: there the issue trackers are reached through
// the account.
const { openPanel, toggle } = usePanelToggle()
// the AI chat's button only once the account has it and the user turned it on
const aiChat = useAiChatAvailability()
</script>

<template>
  <div class="panel-buttons">
    <BaseButton
      variant="plain"
      class="pb-item"
      :class="{ active: openPanel === ISSUES_PANEL_ID }"
      data-test="rightbar-issues"
      :title="$t('nav.issues')"
      :aria-label="$t('nav.issues')"
      :aria-pressed="openPanel === ISSUES_PANEL_ID"
      @click="toggle(ISSUES_PANEL_ID)"
    >
      <CircleDot :size="16" />
    </BaseButton>
    <BaseButton
      variant="plain"
      class="pb-item"
      :class="{ active: openPanel === REPORT_PANEL_ID }"
      data-test="rightbar-report"
      :title="$t('nav.report')"
      :aria-label="$t('nav.report')"
      :aria-pressed="openPanel === REPORT_PANEL_ID"
      @click="toggle(REPORT_PANEL_ID)"
    >
      <SlidersHorizontal :size="16" />
    </BaseButton>
    <BaseButton
      variant="plain"
      class="pb-item"
      :class="{ active: openPanel === DAY_REVIEW_PANEL_ID }"
      data-test="rightbar-day-review"
      :title="$t('dayReview.title')"
      :aria-label="$t('dayReview.title')"
      :aria-pressed="openPanel === DAY_REVIEW_PANEL_ID"
      @click="toggle(DAY_REVIEW_PANEL_ID)"
    >
      <CalendarCheck :size="16" />
    </BaseButton>
    <BaseButton
      variant="plain"
      class="pb-item"
      :class="{ active: openPanel === NOTES_PANEL_ID }"
      data-test="rightbar-notes"
      :title="$t('notes.title')"
      :aria-label="$t('notes.title')"
      :aria-pressed="openPanel === NOTES_PANEL_ID"
      @click="toggle(NOTES_PANEL_ID)"
    >
      <StickyNote :size="16" />
    </BaseButton>
    <BaseButton
      v-if="aiChat.shown.value"
      variant="plain"
      class="pb-item"
      :class="{ active: openPanel === AI_CHAT_PANEL_ID }"
      data-test="rightbar-ai-chat"
      :title="$t('aiChat.title')"
      :aria-label="$t('aiChat.title')"
      :aria-pressed="openPanel === AI_CHAT_PANEL_ID"
      @click="toggle(AI_CHAT_PANEL_ID)"
    >
      <Sparkles :size="16" />
    </BaseButton>
  </div>
</template>

<style scoped>
.panel-buttons {
  display: flex;
  align-items: center;
  gap: var(--space-1);
}
.pb-item {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  /* the rail sets its own size (RightBar.vue) */
  width: var(--pb-size, 24px);
  height: var(--pb-size, 24px);
  border: none;
  background: transparent;
  border-radius: var(--radius-sm);
  color: var(--text-muted);
  cursor: pointer;
  padding: 0;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.pb-item svg {
  width: var(--pb-icon, 16px);
  height: var(--pb-icon, 16px);
}
.pb-item:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.pb-item.active {
  color: var(--primary);
}
</style>
