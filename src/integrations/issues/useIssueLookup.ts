import { computed, ref, watch, type Ref } from 'vue'
import type { IssueSource } from '@/storage/Repository'
import { findIssueReference } from './issueReference'
import {
  IssueApiError,
  SOURCE_NAME,
  type ConfigurationState,
  type ExternalIssue,
  type IssueProvider,
} from './types'

export const LOOKUP_DEBOUNCE_MS = 300

/** What the lookup has to say about the reference in the title. */
export type LookupState =
  /** no reference in the title */
  | { kind: 'idle' }
  /** a reference is there and the provider is being asked */
  | { kind: 'searching'; source: IssueSource }
  /** exactly one issue answers, or the user picked one — it will be linked */
  | { kind: 'found'; issue: ExternalIssue }
  /** more than one issue answers; the user has to say which */
  | { kind: 'choose'; source: IssueSource; candidates: ExternalIssue[] }
  /** the provider knows of no such issue */
  | { kind: 'notFound'; source: IssueSource; reference: string }
  /** the provider is not set up to answer */
  | { kind: 'unconfigured'; source: IssueSource; configuration: ConfigurationState }
  /** the provider failed */
  | { kind: 'error'; source: IssueSource; error: IssueApiError }

/**
 * Looks up the issue a title names while it is being typed — "#ENG-555" for
 * Linear, "#2343" for GitHub — so a task can be created already linked. The
 * reference is exact, so `resolve` is used, not `search`; a full-text hit that
 * merely mentions the number would be the wrong issue.
 *
 * Only a *changed* reference triggers a request: typing around it re-renders
 * the title without asking the provider again. An accepted or chosen issue is
 * pinned — the title may then lose its reference (the badge carries it) and
 * the link stays. A dismissed reference stays dismissed until another one is
 * typed.
 */
export function useIssueLookup(title: Ref<string>, providers: Record<IssueSource, IssueProvider>) {
  const state = ref<LookupState>({ kind: 'idle' })
  const reference = computed(() => findIssueReference(title.value))
  const pinned = ref<ExternalIssue | null>(null)
  /** The issue the task will be linked to, if any. */
  const issue = computed(
    () => pinned.value ?? (state.value.kind === 'found' ? state.value.issue : null),
  )

  let timer: ReturnType<typeof setTimeout> | null = null
  let inFlight: AbortController | null = null
  let dismissed: string | null = null

  function reset(): void {
    if (timer) clearTimeout(timer)
    timer = null
    inFlight?.abort()
    inFlight = null
  }

  watch(
    () => (reference.value ? `${reference.value.source}:${reference.value.text}` : null),
    (key) => {
      reset()
      if (pinned.value) return // the title is theirs to edit; the link holds
      if (!key || key === dismissed) {
        state.value = { kind: 'idle' }
        return
      }
      dismissed = null
      const ref_ = reference.value!
      state.value = { kind: 'searching', source: ref_.source }
      timer = setTimeout(() => void run(ref_.source, ref_.text), LOOKUP_DEBOUNCE_MS)
    },
    { immediate: true },
  )

  async function run(source: IssueSource, text: string): Promise<void> {
    const controller = new AbortController()
    inFlight = controller
    try {
      const provider = providers[source]
      // Asked before resolving: "no such issue" over an unconnected provider is
      // a diagnosis of the wrong problem.
      const configuration = await provider.configuration()
      if (controller.signal.aborted) return
      if (configuration !== 'ready') {
        state.value = { kind: 'unconfigured', source, configuration }
        return
      }
      const found = await provider.resolve(text, controller.signal)
      if (controller.signal.aborted) return
      if (found.length === 0) state.value = { kind: 'notFound', source, reference: text }
      else if (found.length === 1) state.value = { kind: 'found', issue: found[0] }
      else state.value = { kind: 'choose', source, candidates: found }
    } catch (err) {
      if (controller.signal.aborted) return
      const error =
        err instanceof IssueApiError ? err : new IssueApiError('api', (err as Error).message)
      state.value = { kind: 'error', source, error }
    } finally {
      if (inFlight === controller) inFlight = null
    }
  }

  /**
   * Take the issue's own title as the task's: the reference leaves the title,
   * the badge carries it, and the link is pinned so that does not unlink it.
   */
  function accept(): void {
    const found = issue.value
    if (!found) return
    pinned.value = found
    state.value = { kind: 'found', issue: found }
    title.value = found.title
  }

  /** The user picked one of several candidates. Pinned like an accepted one. */
  function choose(candidate: ExternalIssue): void {
    pinned.value = candidate
    state.value = { kind: 'found', issue: candidate }
  }

  /** The user does not want this reference linked — until they type another. */
  function dismiss(): void {
    reset()
    const ref_ = reference.value
    dismissed = ref_ ? `${ref_.source}:${ref_.text}` : null
    pinned.value = null
    state.value = { kind: 'idle' }
  }

  /** The provider's display name for the state's source, for messages. */
  const sourceName = computed(() =>
    'source' in state.value ? SOURCE_NAME[state.value.source] : null,
  )

  return { state, issue, reference, sourceName, accept, choose, dismiss, stop: reset }
}
