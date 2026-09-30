<script setup lang="ts">
import { computed, inject, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { SOURCE_LOGOS } from '@/components/icons/sourceLogo'
import { findIssueReference } from '@/integrations/issues/issueReference'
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
import type { Task } from '@/domain/types'

/**
 * The offer to connect a hand-written task to the issue its title names —
 * "#ENG-555" is Linear's, "#2343" is GitHub's. Nothing is fetched until it is
 * clicked: a title is not a promise that the issue exists, and asking a
 * provider about every task on screen would be a lot of requests for a guess.
 */
const props = defineProps<{ task: Task }>()
/** The issue that was linked. What that means for the task's own title is the
 *  caller's business — this connects a task to an issue, it does not rename it. */
const emit = defineEmits<{ connected: [issue: ExternalIssue] }>()

const { t } = useI18n()
const links = useTaskLinksStore()

// injected so tests can supply fakes; falls back to the real providers in the app
const providers = inject(issueProvidersKey, undefined) ?? {
  linear: createLinearProvider(),
  github: createGithubProvider(),
}

const reference = computed(() => findIssueReference(props.task.title))
// Hidden rather than unmounted once the link exists — the badge takes over the
// space, but this has to stay alive long enough to report what it connected.
const linked = computed(() => links.linkFor(props.task.id) !== null)
const source = computed(() => reference.value?.source ?? 'linear')
const name = computed(() => SOURCE_NAME[source.value])
const logo = computed(() => SOURCE_LOGOS[source.value])
/** With the hash back on, so the button quotes the title rather than paraphrasing it. */
const label = computed(() => `#${reference.value?.text ?? ''}`)

const busy = ref(false)
const message = ref<string | null>(null)
/** More than one issue can answer to "#2343" — one per configured repository —
 *  and only the user knows which was meant. */
const candidates = ref<ExternalIssue[]>([])

let inFlight: AbortController | null = null

function reset(): void {
  inFlight?.abort()
  inFlight = null
  busy.value = false
  message.value = null
  candidates.value = []
}

// A drawer is reused for whichever task is open, so a stale error or a list of
// candidates must not survive the switch to another task.
watch(() => props.task.id, reset)
onUnmounted(reset)

async function connect(): Promise<void> {
  const ref_ = reference.value
  if (!ref_ || busy.value) return
  const controller = new AbortController()
  inFlight?.abort()
  inFlight = controller
  busy.value = true
  message.value = null
  candidates.value = []
  try {
    const provider = providers[ref_.source]
    // Asked before searching: "no such issue" over an unconnected provider is a
    // diagnosis of the wrong problem, and sends the user looking at Linear.
    const state = await provider.configuration()
    if (state !== 'ready') {
      message.value = t(state === 'noScope' ? 'issues.unscoped' : 'issues.unconfigured', {
        name: name.value,
      })
      return
    }
    const found = await provider.resolve(ref_.text, controller.signal)
    if (controller.signal.aborted) return
    if (found.length === 0) {
      message.value = t('taskInfo.connectNotFound', { name: name.value, reference: label.value })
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

function describe(error: IssueApiError): string {
  const { key, params } = issueErrorMessage(error, name.value)
  return t(key, params)
}

/** Store the link. The badge that replaces this button is drawn from the same
 *  store, so nothing here has to tell the parent it succeeded. */
async function attach(issue: ExternalIssue): Promise<void> {
  try {
    await links.link(props.task.id, toTaskLink(issue))
    candidates.value = []
    emit('connected', issue)
  } catch (err) {
    message.value = t('taskInfo.connectFailed', { message: (err as Error).message })
  }
}
</script>

<template>
  <div v-if="reference && !linked" class="issue-connect">
    <button
      type="button"
      class="chip connect"
      data-test="issue-connect"
      :disabled="busy"
      @click="connect"
    >
      <component :is="logo" />
      <span>{{
        busy
          ? $t('taskInfo.connecting', { name })
          : $t('taskInfo.connectIssue', { reference: label, name })
      }}</span>
    </button>

    <!-- One number, several repositories: the choice is the user's, and picking
         for them would silently link the wrong issue. -->
    <div v-if="candidates.length" class="candidates" data-test="issue-connect-choices">
      <span class="lbl">{{ $t('taskInfo.connectPick') }}</span>
      <button
        v-for="candidate in candidates"
        :key="candidate.externalId"
        type="button"
        class="candidate"
        data-test="issue-connect-choice"
        @click="attach(candidate)"
      >
        <span class="ident">{{ candidate.identifier }}</span>
        <span class="candidate-title">{{ candidate.title }}</span>
      </button>
    </div>

    <p v-if="message" class="error" data-test="issue-connect-error">{{ message }}</p>
  </div>
</template>

<style scoped>
.issue-connect {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
}
/* The chip primitive carries the shape; the element's own button styling would
   otherwise fill it with the primary colour, which would read as the page's
   main action rather than an offer. */
.connect {
  background: transparent;
  font-weight: 500;
  cursor: pointer;
}
.connect:hover:not(:disabled) {
  color: var(--text);
  background: var(--surface-hover);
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
