<script setup lang="ts">
import { Check, Plus } from '@lucide/vue'
import type { Project } from '@/domain/types'
import type { IssueDetail } from '@/integrations/issues/types'
import type { LinkRefusal } from '@/composables/useLinkRefusal'
import IssueDetailView from './IssueDetail.vue'
import LinkRefusalNote from './LinkRefusalNote.vue'
import ProjectSelect from './ProjectSelect.vue'

/** One issue in the Issues panel: what can be done with it, then the issue. */
defineProps<{
  detail: IssueDetail | null
  /** a failed fetch, already worded */
  errorMessage: string | null
  loading: boolean
  missing: boolean
  projects: Project[]
  /** the task already holding this issue */
  linkedTaskId: string | null
  adding: boolean
  addNote: LinkRefusal | null
}>()
const projectId = defineModel<string>('projectId', { required: true })
const emit = defineEmits<{ retry: []; add: []; open: [] }>()
</script>

<template>
  <p v-if="errorMessage" class="error" data-test="issue-detail-error">
    {{ errorMessage }}
    <button type="button" class="ghost" data-test="issue-detail-retry" @click="emit('retry')">
      {{ $t('issues.retry') }}
    </button>
  </p>
  <p v-else-if="loading" class="muted" data-test="issue-detail-loading">…</p>
  <p v-else-if="missing" class="muted" data-test="issue-detail-missing">
    {{ $t('issues.detailMissing') }}
  </p>
  <template v-else-if="detail">
    <!-- Everything you can do with the issue, before the issue itself: the
         destination and the Add sit on one row, so the choice and the act
         read as one thing, and neither is below a description that can run
         for screens. -->
    <div class="detail-actions">
      <!-- only when an Add is actually on offer: an already-tracked issue
           has nowhere to put a second copy -->
      <template v-if="!linkedTaskId">
        <ProjectSelect v-model="projectId" :projects="projects" />
        <button
          type="button"
          class="add-btn"
          data-test="detail-add"
          :disabled="adding || projectId === ''"
          :title="projectId === '' ? $t('issues.noProjects') : undefined"
          @click="emit('add')"
        >
          <Plus :size="15" />
          {{ $t('issues.addToTasks') }}
        </button>
      </template>

      <!-- already tracked: say so, and offer the task rather than a second copy -->
      <div v-else class="tracked" data-test="detail-already-added">
        <span class="tracked-note">
          <Check :size="14" />
          {{ $t('issues.alreadyAdded') }}
        </span>
        <button type="button" class="secondary" data-test="detail-open-task" @click="emit('open')">
          {{ $t('issues.openTask') }}
        </button>
      </div>
    </div>

    <LinkRefusalNote
      v-if="addNote"
      :message="addNote.message"
      :task-id="addNote.taskId"
      :warning="addNote.warning"
      :data-test="addNote.warning ? 'issue-add-warning' : 'issue-add-error'"
    />

    <IssueDetailView :detail="detail" />
  </template>
</template>

<style scoped>
.ghost {
  background: transparent;
  border-color: var(--border);
  color: var(--text-muted);
}
/* Destination and Add — one row, above the issue. Aligned to the bottom so the
   button lines up with the select rather than with the label stacked over it;
   wraps rather than squeezing at the panel's 280px minimum. */
.detail-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: var(--space-2) var(--space-3);
}
.tracked {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}
.tracked-note {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  font-size: 0.85rem;
  color: var(--success);
}
.add-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  font-size: 0.85rem;
}
.add-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.error {
  margin: 0;
  color: var(--danger);
}
</style>
