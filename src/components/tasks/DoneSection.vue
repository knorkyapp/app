<script setup lang="ts">
import { ref, useId } from 'vue'
import { useRouter } from 'vue-router'
import { ArrowRight, ChevronRight } from '@lucide/vue'
import TaskListCard from './TaskListCard.vue'
import type { TaskGroup } from '@/composables/useTaskGroups'
import BaseButton from '@/components/ui/BaseButton.vue'

// A project's done tasks, folded under a "Done" pill: the recent ones under
// date headings, and a link to the Done page for the rest. The pill is a
// disclosure button with the open-page button beside it, not inside it: a
// `<summary>` holding a button is a control inside a control.
defineProps<{ group: TaskGroup }>()
const router = useRouter()
const open = ref(false)
const listId = useId()
</script>

<template>
  <div class="done-section" :class="{ open }" data-test="done-section">
    <div class="done-summary">
      <BaseButton
        variant="plain"
        class="done-pill"
        data-test="done-toggle"
        :aria-expanded="open"
        :aria-controls="listId"
        @click="open = !open"
      >
        <ChevronRight class="chev" :size="16" aria-hidden="true" />
        <span class="done-label">{{ $t('tasks.done') }}</span>
        <span class="done-count">{{ group.done.length }}</span>
      </BaseButton>
      <BaseButton
        variant="plain"
        class="done-open"
        data-test="done-open-page"
        :title="$t('tasks.allDone')"
        :aria-label="$t('tasks.allDone')"
        @click="router.push(`/done?project=${group.project.id}`)"
      >
        <ArrowRight :size="14" aria-hidden="true" />
      </BaseButton>
    </div>
    <div v-show="open" :id="listId">
      <ul class="cards done-list">
        <template v-for="bucket in group.doneBuckets" :key="bucket.key">
          <li class="date-sep" data-test="done-date-sep">{{ bucket.label }}</li>
          <TaskListCard
            v-for="task in bucket.tasks"
            :key="task.id"
            :task="task"
            :color="group.project.color"
          />
        </template>
      </ul>
      <RouterLink class="done-more" :to="`/done?project=${group.project.id}`" data-test="done-more">
        {{
          group.olderDone > 0 ? $t('tasks.olderDone', { n: group.olderDone }) : $t('tasks.allDone')
        }}
        →
      </RouterLink>
    </div>
  </div>
</template>

<style scoped src="./task-list.css"></style>
<style scoped>
.done-section {
  margin-top: var(--space-2);
}
/* full-width row: holds the pill at the start and the open-page button at the end */
.done-summary {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  user-select: none;
}
/* the pill is only the disclosure control — the button deliberately sits outside it */
.done-pill {
  display: inline-flex;
  border: none;
  background: transparent;
  cursor: pointer;
  align-items: center;
  gap: var(--space-2);
  width: fit-content;
  padding: var(--space-1) var(--space-3) var(--space-1) var(--space-2);
  border-radius: 999px;
  color: var(--text-muted);
  font-size: 0.8rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  transition:
    background 0.12s ease,
    color 0.12s ease;
}
/* hover is scoped to the pill itself, not the whole summary row — otherwise
   hovering the open-page button would light up the pill as well */
.done-pill:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.done-summary .chev {
  transition: transform 0.18s ease;
}
.done-section.open .done-summary .chev {
  transform: rotate(90deg);
}
/* opens the full Done page; pinned to the end of the row, hovers independently */
.done-open {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  margin-left: auto;
  padding: 2px 4px;
  border: none;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.done-open:hover {
  background: var(--surface-hover);
  color: var(--text);
}
.done-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 1.25rem;
  height: 1.25rem;
  padding: 0 0.35rem;
  border-radius: 999px;
  background: var(--surface-hover);
  color: var(--text-muted);
  font-size: 0.72rem;
  font-weight: 700;
  letter-spacing: 0;
}
.done-list {
  margin-top: var(--space-2);
}
.done-more {
  display: inline-block;
  margin: var(--space-2) 0 0 var(--space-2);
  padding: var(--space-1) var(--space-2);
  border-radius: var(--radius-sm);
  color: var(--text-muted);
  font-size: 0.85rem;
  text-decoration: none;
}
.done-more:hover {
  background: var(--surface-hover);
  color: var(--text);
}
@media (prefers-reduced-motion: reduce) {
  .done-summary .chev {
    transition: none;
  }
}
</style>
