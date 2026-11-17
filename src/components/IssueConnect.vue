<script setup lang="ts">
import { computed, inject, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { SOURCE_LOGOS } from '@/components/icons/sourceLogo'
import { findIssueReference, type TypedIssueReference } from '@/integrations/issues/issueReference'
import { issueErrorMessage } from '@/integrations/issues/errorMessage'
import { createLinearProvider } from '@/integrations/issues/linearProvider'
import { createGithubProvider } from '@/integrations/issues/githubProvider'
import {
  issueProvidersKey,
  IssueApiError,
  SOURCE_NAME,
  toTaskLink,
  type ExternalIssue,
} from '@/integrations/issues/types'
import { useTaskLinksStore } from '@/stores/taskLinks'
import { useLinkRefusal } from '@/composables/useLinkRefusal'
import IssueIdForm from '@/components/IssueIdForm.vue'
import LinkRefusalNote from '@/components/issues/LinkRefusalNote.vue'
import IssuePullOffer from '@/components/issues/IssuePullOffer.vue'
import type { Task } from '@/domain/types'
import { isPlanLimitError } from '@/capabilities/planLimitError'
import BaseButton from '@/components/ui/BaseButton.vue'

/**
 * The offer to connect a hand-written task to the issue its title names —
 * "#ENG-555" is Linear's, "#2343" is GitHub's. Nothing is fetched until it is
 * clicked: a title is not a promise that the issue exists, and asking a
 * provider about every task on screen would be a lot of requests for a guess.
 *
 * A title that names no issue gets "Link" instead: the user types the ID (or
 * pastes the link) and it is looked up the same way.
 *
 * A task holds any number of issues and pull requests, so "Link" stays on
 * offer. The title's own issue is offered until the task has a link in its
 * tracker.
 */
const props = defineProps<{ task: Task }>()
/** The issue that was linked. What that means for the task's own title is the
 *  caller's business — this connects a task to an issue, it does not rename it. */
const emit = defineEmits<{ connected: [issue: ExternalIssue] }>()

const { t } = useI18n()
const links = useTaskLinksStore()
const refusal = useLinkRefusal()

// injected so tests can supply fakes; falls back to the real providers in the app
const providers = inject(issueProvidersKey, undefined) ?? {
  linear: createLinearProvider(),
  github: createGithubProvider(),
}

const reference = computed(() => findIssueReference(props.task.title))
/** The title's issue, until the task has a link in its tracker. */
const titleOffer = computed(() => {
  const named = reference.value
  if (!named) return null
  return links.linksFor(props.task.id).some((l) => l.source === named.source) ? null : named
})
/** The reference being looked up: one typed by hand, else the title's. */
const active = ref<TypedIssueReference | null>(null)
const source = computed(() => (active.value ?? titleOffer.value)?.source ?? 'linear')
const name = computed(() => SOURCE_NAME[source.value])
const logo = computed(() => SOURCE_LOGOS[source.value])
/** With the hash back on, so the button quotes the title rather than paraphrasing it. */
const label = computed(() => `#${titleOffer.value?.text ?? ''}`)

const busy = ref(false)
/** Bumped after a link is made, so the ID field starts over closed. */
const formKey = ref(0)
/** A GitHub issue just linked: its pull requests are offered too. */
const pullsOf = ref<ExternalIssue | null>(null)
const message = ref<string | null>(null)
/** The other task `message` is about, to offer it. */
const holderId = ref<string | null>(null)
/** `message` warns about a link that was made, rather than reporting a failure. */
const warning = ref(false)
/** More than one issue can answer to "#2343" — one per configured repository —
 *  and only the user knows which was meant. */
const candidates = ref<ExternalIssue[]>([])

let inFlight: AbortController | null = null

function reset(): void {
  inFlight?.abort()
  inFlight = null
  busy.value = false
  message.value = null
  holderId.value = null
  warning.value = false
  candidates.value = []
  active.value = null
}

// A drawer is reused for whichever task is open, so a stale error or a list of
// candidates must not survive the switch to another task.
watch(() => props.task.id, reset)
onUnmounted(reset)

async function connect(typed?: TypedIssueReference): Promise<void> {
  const ref_ = typed ?? titleOffer.value
  if (!ref_ || busy.value) return
  active.value = typed ?? null
  const controller = new AbortController()
  inFlight?.abort()
  inFlight = controller
  busy.value = true
  message.value = null
  holderId.value = null
  warning.value = false
  candidates.value = []
  try {
    const provider = providers[ref_.source]
    // Asked before searching: "no such issue" over an unconnected provider is a
    // diagnosis of the wrong problem, and sends the user looking at Linear.
    const state = await provider.configuration()
    if (controller.signal.aborted) return
    if (state !== 'ready') {
      message.value = t(state === 'noScope' ? 'issues.unscoped' : 'issues.unconfigured', {
        name: name.value,
      })
      return
    }
    const all = await provider.resolve(ref_.text, controller.signal)
    if (controller.signal.aborted) return
    // A pasted GitHub link names its repository: the same number elsewhere is not it.
    const repo = typed?.repo?.toLowerCase()
    const found = repo ? all.filter((i) => i.externalId.toLowerCase().startsWith(`${repo}#`)) : all
    if (found.length === 0) {
      message.value = t('taskInfo.connectNotFound', {
        name: name.value,
        reference: `#${ref_.text}`,
      })
      return
    }
    if (found.length === 1) {
      await attach(found[0])
      return
    }
    candidates.value = found
  } catch (err) {
    if (controller.signal.aborted) return
    message.value =
      err instanceof IssueApiError
        ? describe(err)
        : t('taskInfo.connectFailed', { message: (err as Error).message })
  } finally {
    if (inFlight === controller) busy.value = false
  }
}

function onInvalid(): void {
  candidates.value = []
  holderId.value = null
  warning.value = false
  message.value = t('taskInfo.linkIssueInvalid')
}

function describe(error: IssueApiError): string {
  const { key, params } = issueErrorMessage(error, name.value)
  return t(key, params)
}

/** Store the link. The badge that replaces this button is drawn from the same
 *  store, so nothing here has to tell the parent it succeeded. */
async function attach(issue: ExternalIssue): Promise<void> {
  // on this very task already: nothing to do, and "linked to the task …" with
  // a way to open it would only point back here
  const own = links.linksFor(props.task.id)
  if (own.some((l) => l.source === issue.source && l.externalId === issue.externalId)) {
    candidates.value = []
    holderId.value = null
    warning.value = false
    message.value = t('issues.taskAlreadyLinked', { issue: issue.identifier })
    return
  }
  try {
    await links.link(props.task.id, toTaskLink(issue))
    candidates.value = []
    // the field folds back into "Link", ready for the next one
    formKey.value++
    pullsOf.value = issue.source === 'github' && issue.kind === 'issue' ? issue : null
    // allowed, but rarely meant: say which other task holds it
    const shared = await refusal.sharedWarning(
      props.task.id,
      issue.source,
      issue.externalId,
      issue.identifier,
    )
    message.value = shared?.message ?? null
    holderId.value = shared?.taskId ?? null
    warning.value = shared !== null
    emit('connected', issue)
  } catch (err) {
    if (isPlanLimitError(err)) return // the upgrade window says why
    const said = refusal.describe(err, 'taskInfo.connectFailed')
    message.value = said.message
    holderId.value = said.taskId
    warning.value = false
  }
}
</script>

<template>
  <div class="issue-connect">
    <BaseButton
      v-if="titleOffer"
      variant="plain"
      class="connect"
      data-test="issue-connect"
      :disabled="busy"
      @click="connect()"
    >
      <component :is="logo" />
      <span>{{
        busy
          ? $t('taskInfo.connecting', { name })
          : $t('taskInfo.connectIssue', { reference: label, name })
      }}</span>
    </BaseButton>
    <IssueIdForm
      v-else
      :key="formKey"
      :busy="busy"
      @submit="connect"
      @invalid="onInvalid"
      @cancel="reset"
    />

    <!-- One number, several repositories: the choice is the user's, and picking
         for them would silently link the wrong issue. -->
    <div v-if="candidates.length" class="candidates" data-test="issue-connect-choices">
      <span class="lbl">{{ $t('taskInfo.connectPick') }}</span>
      <BaseButton
        v-for="candidate in candidates"
        :key="candidate.externalId"
        variant="plain"
        class="candidate"
        data-test="issue-connect-choice"
        @click="attach(candidate)"
      >
        <span class="ident">{{ candidate.identifier }}</span>
        <span class="candidate-title">{{ candidate.title }}</span>
      </BaseButton>
    </div>

    <LinkRefusalNote
      v-if="message"
      :message="message"
      :task-id="holderId"
      :warning="warning"
      :data-test="warning ? 'issue-connect-warning' : 'issue-connect-error'"
    />

    <IssuePullOffer
      v-if="pullsOf"
      :key="pullsOf.externalId"
      :task-id="task.id"
      :issue="pullsOf"
      :provider="providers.github"
      @done="pullsOf = null"
    />
  </div>
</template>

<style scoped>
.issue-connect {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
}
/* The shape of "Add tag" and of "Link" (IssueIdForm), which it stands in for:
   a dashed pill, an offer rather than something the task already has. */
.connect {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: var(--space-1) var(--space-3);
  border: 1px dashed var(--border);
  border-radius: 999px;
  background: transparent;
  color: var(--text-muted);
  font: inherit;
  font-size: 0.82rem;
  line-height: 1.5;
  cursor: pointer;
}
.connect:hover:not(:disabled) {
  border-color: var(--text-muted);
  color: var(--text);
  background: transparent;
  filter: none;
}
.connect:disabled {
  cursor: default;
  opacity: 0.7;
}
.candidates {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  gap: var(--space-1);
  width: 100%;
}
.lbl {
  font-size: 0.85rem;
  color: var(--text-muted);
}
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
