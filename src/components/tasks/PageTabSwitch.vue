<script setup lang="ts">
import { ListTodo, StickyNote } from '@lucide/vue'
import { useViewStore } from '@/stores/view'
import BaseButton from '@/components/ui/BaseButton.vue'

// The tasks page's switch between the open client's or project's tasks and
// its notes: one pill, two icons, tasks first; the one that is on is filled
// in. The project pills beside it filter whichever side is open.
const view = useViewStore()
</script>

<template>
  <div class="switch" role="group" :aria-label="$t('tasks.showWhat')">
    <BaseButton
      variant="plain"
      class="half"
      :class="{ on: view.pageTab !== 'notes' }"
      :aria-pressed="view.pageTab !== 'notes'"
      :title="$t('notes.tabTasks')"
      :aria-label="$t('notes.tabTasks')"
      data-test="tab-tasks"
      @click="view.showTab('tasks')"
    >
      <ListTodo :size="15" aria-hidden="true" />
    </BaseButton>
    <BaseButton
      variant="plain"
      class="half"
      :class="{ on: view.pageTab === 'notes' }"
      :aria-pressed="view.pageTab === 'notes'"
      :title="$t('notes.tabNotes')"
      :aria-label="$t('notes.tabNotes')"
      data-test="tab-notes"
      @click="view.showTab('notes')"
    >
      <StickyNote :size="15" aria-hidden="true" />
    </BaseButton>
  </div>
</template>

<style scoped>
/* one pill as tall as the project pills beside it (--pill-h from the row) */
.switch {
  display: inline-flex;
  flex: none;
  height: var(--pill-h, 30px);
  padding: 2px;
  gap: 2px;
  border: 1px solid var(--border);
  border-radius: 999px;
  /* no fill of its own: the half that is on stands against the page, which
     gives it more contrast than the surface tint would */
  background: transparent;
}
.half {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: calc(var(--pill-h, 30px) + 6px);
  height: 100%;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
.half:hover {
  color: var(--text);
  filter: none;
}
.half.on {
  background: var(--primary);
  color: var(--on-primary);
  box-shadow: 0 1px 2px rgb(0 0 0 / 0.25);
}
.half.on:hover {
  color: var(--on-primary);
}
</style>
