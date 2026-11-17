<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { X } from '@lucide/vue'
import { SOURCE_LOGOS } from '@/components/icons/sourceLogo'
import { issueErrorMessage } from '@/integrations/issues/errorMessage'
import { toTaskLink, type ExternalIssue } from '@/integrations/issues/types'
import { useIssueStateLabel } from '@/composables/useIssueStateLabel'
import type { LookupState } from '@/integrations/issues/useIssueLookup'
import type { TaskLink } from '@/storage/Repository'
import IssueBadge from '@/components/IssueBadge.vue'
import BaseButton from '@/components/ui/BaseButton.vue'

// Under the new task's title: what the lookup of the issue the title names has
// found — the badge the card will carry, a choice between several, or why
// there is nothing to link. Picking an issue creates the task.
const props = defineProps<{
  lookup: LookupState
  sourceName: string | null
  /** The issue the task will be linked to, once known. */
  issue: ExternalIssue | null
  /** The reference in the title, without its `#`. */
  reference: string | null
  /** The title is only the reference: Tab takes the issue's title. */
  tabHint: boolean
}>()
const emit = defineEmits<{ create: [issue: ExternalIssue]; dismiss: [] }>()
const { t } = useI18n()
const stateLabel = useIssueStateLabel()
/** Each candidate's state in words, by its place in the list. */
const candidateStates = computed(() =>
  props.lookup.kind === 'choose'
    ? props.lookup.candidates.map((c) => stateLabel(c.source, c.stateName, c.status))
    : [],
)

/** The badge the created task will carry, in the shape IssueBadge reads. */
const badgeLink = computed<TaskLink | null>(() =>
  props.issue ? { id: '', taskId: '', linkedAt: '', ...toTaskLink(props.issue) } : null,
)
const lookupLogo = computed(() =>
  'source' in props.lookup ? SOURCE_LOGOS[props.lookup.source] : null,
)
/** What a lookup that found nothing to link has to say. */
const lookupNote = computed(() => {
  const s = props.lookup
  const name = props.sourceName ?? ''
  switch (s.kind) {
    case 'notFound':
      return t('taskInfo.connectNotFound', { name, reference: `#${s.reference}` })
    case 'unconfigured':
      return t(s.configuration === 'noScope' ? 'issues.unscoped' : 'issues.unconfigured', { name })
    case 'error': {
      const { key, params } = issueErrorMessage(s.error, name)
      return t(key, params)
    }
    default:
      return null
  }
})
</script>

<template>
  <div v-if="lookup.kind !== 'idle'" class="issue-lookup" data-test="task-issue-lookup">
    <div
      v-if="lookup.kind === 'searching'"
      class="issue-line muted"
      data-test="task-issue-searching"
    >
      <component :is="lookupLogo" class="issue-logo" />
      <span class="issue-text">{{ $t('taskInfo.connecting', { name: sourceName }) }}</span>
    </div>

    <!-- the badge the card will carry; clicking it creates the task now -->
    <div v-else-if="lookup.kind === 'found' && badgeLink" class="issue-line">
      <BaseButton
        variant="plain"
        class="badge-btn"
        data-test="task-issue-match"
        :title="$t('task.createLinked', { reference: badgeLink.identifier })"
        @click="emit('create', lookup.issue)"
      >
        <IssueBadge :link="badgeLink" static />
      </BaseButton>
      <span v-if="tabHint" class="issue-hint muted">{{ $t('task.tabToTakeTitle') }}</span>
      <BaseButton
        variant="plain"
        class="issue-dismiss"
        data-test="task-issue-dismiss"
        :title="$t('task.dontLink', { reference: `#${reference ?? ''}` })"
        @click="emit('dismiss')"
      >
        <X :size="14" />
      </BaseButton>
    </div>

    <!-- one number, several repositories: the choice is the user's, and
         the choice creates the task right away -->
    <div v-else-if="lookup.kind === 'choose'" class="issue-choices" data-test="task-issue-choices">
      <span class="issue-pick">{{ $t('taskInfo.connectPick') }}</span>
      <BaseButton
        v-for="(candidate, i) in lookup.candidates"
        :key="candidate.externalId"
        variant="plain"
        class="issue-line choice"
        data-test="task-issue-choice"
        @click="emit('create', candidate)"
      >
        <component :is="lookupLogo" class="issue-logo" />
        <span class="issue-ident">{{ candidate.identifier }}</span>
        <span class="issue-text" :title="candidate.title">{{ candidate.title }}</span>
        <span v-if="candidateStates[i]" class="issue-state">{{ candidateStates[i] }}</span>
      </BaseButton>
    </div>

    <div v-else class="issue-line muted" data-test="task-issue-note">
      <component :is="lookupLogo" class="issue-logo" />
      <span class="issue-text">{{ lookupNote }}</span>
    </div>
  </div>
</template>

<style scoped>
.issue-lookup {
  padding: 0 var(--space-3);
}
.issue-line {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: 100%;
  min-height: 32px;
  padding: 0 var(--space-2);
  border-radius: var(--radius-sm);
  font-size: 0.82rem;
  color: var(--text-muted);
}
.issue-line.choice {
  border: none;
  background: transparent;
  font: inherit;
  font-size: 0.82rem;
  color: var(--text);
  text-align: left;
  cursor: pointer;
}
.issue-line.choice:hover {
  background: var(--surface-hover);
}
.issue-logo {
  flex: none;
  width: 14px;
  height: 14px;
  opacity: 0.8;
}
.issue-ident {
  flex: none;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--primary);
}
.issue-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.issue-state {
  flex: none;
  font-size: 0.72rem;
  color: var(--text-muted);
}
/* the badge is the task card's own chip; the button around it is invisible,
   so clicking the chip is what creates */
.badge-btn {
  display: inline-flex;
  padding: 0;
  border: none;
  background: transparent;
  cursor: pointer;
}
.badge-btn:hover :deep(.chip) {
  color: var(--text);
  background: var(--surface-hover);
}
.issue-hint {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 0.75rem;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.issue-dismiss {
  flex: none;
  margin-left: auto;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  padding: 0;
  border: none;
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}
.issue-dismiss:hover {
  background: color-mix(in srgb, var(--text) 10%, transparent);
  color: var(--text);
}
.issue-choices {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.issue-pick {
  padding: 0 var(--space-2) var(--space-1);
  font-size: 0.72rem;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted);
}
</style>
