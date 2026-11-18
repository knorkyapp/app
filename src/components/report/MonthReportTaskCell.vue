<script setup lang="ts">
import CopyButton from '@/components/CopyButton.vue'
import type { ReportTaskRow } from '@/utils/monthReport'
import BaseButton from '@/components/ui/BaseButton.vue'

// The task column of a month report row: the issue id and the title, each led
// by its own copy button, and the project below when it is shown.
defineProps<{ row: ReportTaskRow; showProject: boolean }>()
const emit = defineEmits<{ open: [taskId: string] }>()
</script>

<template>
  <div class="task-cell">
    <div v-if="row.identifier" class="ident-cell" data-test="report-issue">
      <CopyButton :text="row.identifier" :label="$t('report.copyIssue')" />
      <span class="ident-value">{{ row.identifier }}</span>
    </div>
    <div class="title-cell">
      <CopyButton :text="row.title" :label="$t('report.copyTask')" />
      <BaseButton
        variant="plain"
        class="task-title"
        data-test="report-task-open"
        @click="emit('open', row.taskId)"
      >
        {{ row.title }}
      </BaseButton>
    </div>
    <div v-if="showProject" class="proj muted">{{ row.projectName }}</div>
  </div>
</template>

<style scoped>
/* Issue id and task title are stacked lines, each led by its own copy button.
   The buttons share one column at the left edge, so the two values line up and
   the icon you press sits next to the value it copies. */
.task-cell {
  --copy-w: 24px; /* CopyButton's box, which the project subline indents past */
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  min-width: 0;
}
.ident-cell,
.title-cell {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-width: 0;
}
.ident-value {
  font-size: 0.78rem;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}
.task-title {
  display: block;
  padding: 0;
  background: none;
  border: none;
  font: inherit;
  font-size: 0.85rem;
  font-weight: 500;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.task-title:hover {
  color: var(--primary);
  text-decoration: underline;
}
.proj {
  font-size: 0.8rem;
  /* clears the copy column so the subline hangs under the title, not the icon */
  padding-left: calc(var(--copy-w) + var(--space-1));
}

/* Phone (PHONE_MAX_WIDTH): with no hover to reveal them, the copy buttons
   only took room, so they go and the lines start at the edge. */
@media (max-width: 640px) {
  .task-cell :deep(.copy) {
    display: none;
  }
  .proj {
    padding-left: 0;
  }
}
</style>
