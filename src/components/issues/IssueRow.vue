<script setup lang="ts">
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Check, GitPullRequest, Plus } from '@lucide/vue'
import { issueLocation } from '@/panels/issueLocation'
import type { ExternalIssue } from '@/integrations/issues/types'
import { useIssueStateLabel } from '@/composables/useIssueStateLabel'
import BaseButton from '@/components/ui/BaseButton.vue'

// One issue in a list, with its Add / already-added control. Shared by the
// suggested and search lists so the two can never drift apart.
const props = defineProps<{
  issue: ExternalIssue
  /** The task already holding this issue, if any — switches Add to "open". */
  linkedTaskId: string | null
  /** This row's Add is in flight. */
  adding: boolean
  /** Nowhere is chosen to put the task. */
  noPlace?: boolean
}>()

const emit = defineEmits<{ add: []; open: [taskId: string] }>()

const router = useRouter()
const route = useRoute()
const stateLabel = useIssueStateLabel()
const state = computed(() =>
  stateLabel(props.issue.source, props.issue.stateName, props.issue.status),
)

// The row body opens this issue's detail view — the same destination the badge
// on a task points at. The Add control is a sibling, so it keeps its own click.
function show(): void {
  void router.push({
    query: issueLocation(route.query, props.issue.source, props.issue.externalId),
  })
}
</script>

<template>
  <li class="row" data-test="issue-row">
    <BaseButton
      variant="plain"
      class="row-open"
      data-test="issue-show"
      :title="$t('issues.showDetail')"
      @click="show"
    >
      <!-- GitHub's search answers with pull requests too; the mark is what says
           which one a row is, since the identifier looks identical either way -->
      <GitPullRequest
        v-if="issue.kind === 'pull'"
        :size="13"
        class="kind"
        data-test="issue-kind-pull"
        :aria-label="$t('issues.pullRequest')"
      />
      <span class="ident">{{ issue.identifier }}</span>
      <span class="title">{{ issue.title }}</span>
    </BaseButton>
    <span v-if="state" class="state muted">{{ state }}</span>
    <BaseButton
      v-if="linkedTaskId"
      variant="outline"
      class="row-btn"
      data-test="issue-added"
      :title="$t('issues.openTask')"
      :aria-label="$t('issues.openTask')"
      @click="emit('open', linkedTaskId)"
    >
      <Check :size="15" />
    </BaseButton>
    <BaseButton
      v-else
      variant="plain"
      class="row-btn"
      data-test="issue-add"
      :title="noPlace ? $t('issues.noProjects') : $t('issues.add')"
      :aria-label="$t('issues.add')"
      :disabled="adding || noPlace"
      @click="emit('add')"
    >
      <Plus :size="15" />
    </BaseButton>
  </li>
</template>

<style scoped>
.row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--border);
}
.row:last-child {
  border-bottom: none;
}
/* The row body is the link into the detail view. It has to shed the global
   button styling wholesale — fill, border, padding and weight — so it still
   reads as a table row rather than a control. */
.row-open {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.row-open:hover {
  filter: none; /* the global button:hover brightens; the row underlines instead */
}
.row-open:hover .title {
  text-decoration: underline;
}
.ident {
  flex: none;
  font-variant-numeric: tabular-nums;
  color: var(--text-muted);
}
/* sits inside the row's gap, tight against the identifier it qualifies */
.kind {
  flex: none;
  margin-right: calc(-1 * var(--space-2));
  color: var(--text-muted);
}
.title {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.state {
  flex: none;
  font-size: 0.8rem;
}
/* square icon buttons: the row has to stay legible at the panel's 280px
   minimum, where a text label would crowd out the issue title */
.row-btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  padding: 0;
}
</style>
