<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue'
import { X } from '@lucide/vue'
import { toTaskLink, type ExternalIssue, type IssueProvider } from '@/integrations/issues/types'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useLinkRefusal } from '@/composables/useLinkRefusal'
import LinkRefusalNote from '@/components/issues/LinkRefusalNote.vue'
import { isPlanLimitError } from '@/capabilities/planLimitError'
import BaseButton from '@/components/ui/BaseButton.vue'

/**
 * Right after a GitHub issue is linked: the pull requests that mention it, to
 * link with one tap each. An offer, never done on its own — a PR that only
 * mentions the issue may not be part of this task's work. Only one no other
 * task holds is offered. Nothing to offer, or no answer from GitHub, offers
 * nothing; the issue stays linked either way.
 */
const props = defineProps<{ taskId: string; issue: ExternalIssue; provider: IssueProvider }>()
const emit = defineEmits<{ done: [] }>()

const links = useTaskLinksStore()
const refusal = useLinkRefusal()

const pulls = ref<ExternalIssue[]>([])
const message = ref<string | null>(null)
const holderId = ref<string | null>(null)
const controller = new AbortController()

onMounted(async () => {
  let found: ExternalIssue[] = []
  try {
    found = (await props.provider.pullsFor?.(props.issue.externalId, controller.signal)) ?? []
  } catch {
    // an extra, not the link itself: without an answer there is simply no offer
  }
  if (controller.signal.aborted) return
  pulls.value = found.filter((p) => links.taskForIssue(p.source, p.externalId) === null)
  if (!pulls.value.length) emit('done')
})
onUnmounted(() => controller.abort())

async function link(pull: ExternalIssue): Promise<void> {
  message.value = null
  holderId.value = null
  try {
    await links.link(props.taskId, toTaskLink(pull))
    pulls.value = pulls.value.filter((p) => p.externalId !== pull.externalId)
    if (!pulls.value.length) emit('done')
  } catch (err) {
    if (isPlanLimitError(err)) return // the upgrade window says why
    const said = refusal.describe(err, 'taskInfo.connectFailed')
    message.value = said.message
    holderId.value = said.taskId
  }
}
</script>

<template>
  <div v-if="pulls.length" class="pull-offer" data-test="issue-pull-offer">
    <div class="head">
      <span class="lbl">{{ $t('taskInfo.pullOffer') }}</span>
      <BaseButton
        variant="plain"
        class="dismiss"
        data-test="issue-pull-dismiss"
        :aria-label="$t('taskInfo.pullOfferDismiss')"
        :title="$t('taskInfo.pullOfferDismiss')"
        @click="emit('done')"
      >
        <X :size="14" />
      </BaseButton>
    </div>
    <BaseButton
      v-for="pull in pulls"
      :key="pull.externalId"
      variant="plain"
      class="candidate"
      data-test="issue-pull-choice"
      @click="link(pull)"
    >
      <span class="ident">{{ pull.identifier }}</span>
      <span class="candidate-title">{{ pull.title }}</span>
    </BaseButton>
    <LinkRefusalNote v-if="message" :message="message" :task-id="holderId" />
  </div>
</template>

<style scoped>
.pull-offer {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--space-1);
  width: 100%;
}
.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}
.lbl {
  font-size: 0.85rem;
  color: var(--text-muted);
}
.dismiss {
  display: inline-flex;
  align-items: center;
  padding: var(--space-1);
  background: transparent;
  color: var(--text-muted);
}
.dismiss:hover {
  color: var(--text);
  background: var(--surface-hover);
  filter: none;
}
/* the same row IssueConnect shows for "which one is it?" */
.candidate {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  border: 1px solid var(--border);
  border-radius: var(--radius-sm);
  background: var(--surface);
  color: var(--text);
  font-weight: 500;
  text-align: left;
}
.candidate:hover {
  background: var(--surface-hover);
  filter: none;
}
.ident {
  flex: none;
  font-size: 0.78rem;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}
.candidate-title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
