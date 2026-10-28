import type { InjectionKey } from 'vue'
import type { IssueSource, IssueStatus, NewTaskLink } from '@/storage/Repository'

export type { IssueSource, IssueStatus }

/** The sources the panel offers, in the order its switcher shows them. */
export const ISSUE_SOURCES: readonly IssueSource[] = ['linear', 'github'] as const

/** Brand names, deliberately not translated — they are the same in every locale. */
export const SOURCE_NAME: Record<IssueSource, string> = {
  linear: 'Linear',
  github: 'GitHub',
}

/** GitHub returns pull requests from the same search as issues; Linear has only
 *  issues. The panel marks the difference rather than hiding it. */
export type IssueKind = 'issue' | 'pull'

export interface ExternalIssue {
  source: IssueSource
  /** the provider's stable key — not the human identifier */
  externalId: string
  /** what humans recognise, e.g. "ENG-214" or "web#42" */
  identifier: string
  title: string
  url: string
  /** The tracker's own name for the state: Linear's workflow state as the
   *  workspace calls it, GitHub's `GithubState` machine value — which the
   *  screen translates (`useIssueStateLabel`). */
  stateName: string | null
  /** The state's category, for its icon. Null when the tracker said nothing
   *  the app can place. */
  status: IssueStatus | null
  kind: IssueKind
}

/** The provider-side half of the suggestion filters. "Already tracked" is
 *  deliberately absent: only the caller knows which tasks exist, and applying it
 *  locally costs no request. */
export interface SuggestOptions {
  /** Restrict to issues assigned to the token's own user. */
  assignedToMe: boolean
  /** Drop completed and canceled issues. */
  openOnly: boolean
}

/** One issue in full, for the panel's detail view. Everything beyond the list
 *  shape is optional at the source — both Linear and GitHub leave any of it unset. */
export interface IssueDetail extends ExternalIssue {
  description: string | null
  assigneeName: string | null
  /** Linear's team; GitHub's repository. Labelled per source by the detail view. */
  teamName: string | null
  priorityLabel: string | null
  labels: string[]
  updatedAt: string | null
}

/**
 * Whether a provider can be used, and if not, what is missing. A plain boolean
 * cannot carry that: GitHub needs a token *and* a repository scope, and being
 * told to "connect GitHub" when the token is already stored describes a problem
 * the user does not have.
 */
export type ConfigurationState =
  /** usable */
  | 'ready'
  /** no credential stored */
  | 'noToken'
  /** connected, but nothing named for it to search */
  | 'noScope'

export interface IssueProvider {
  readonly id: IssueSource
  configuration(): Promise<ConfigurationState>
  search(query: string, signal?: AbortSignal): Promise<ExternalIssue[]>
  /** What to offer before anything is typed. */
  suggest(options: SuggestOptions, signal?: AbortSignal): Promise<ExternalIssue[]>
  /** One issue by its provider key. Null when it no longer exists — a deleted
   *  issue is an answer, not a failure. */
  get(externalId: string, signal?: AbortSignal): Promise<IssueDetail | null>
  /**
   * The issues a human reference names, e.g. "ENG-214" or "2343" — what a task
   * title carries. Not `search`: a reference is an exact name, and a full-text
   * hit that merely mentions it is the wrong issue to link.
   *
   * A list because GitHub can honestly answer with more than one: the same
   * number exists in every configured repository. Empty means the provider
   * knows of no such issue.
   */
  resolve(reference: string, signal?: AbortSignal): Promise<ExternalIssue[]>
  /**
   * The pull requests that mention an issue, to offer linking them too. Only
   * GitHub has them; an issue that no longer exists has none.
   */
  pullsFor?(externalId: string, signal?: AbortSignal): Promise<ExternalIssue[]>
}

export type IssueErrorKind = 'auth' | 'rateLimit' | 'network' | 'api'

/** One error type so the panel can branch on `kind` instead of parsing messages. */
export class IssueApiError extends Error {
  readonly kind: IssueErrorKind
  readonly retryAfter: number | null
  /** the tracker's HTTP status, for an `api` error that has one */
  readonly status: number | null
  constructor(
    kind: IssueErrorKind,
    message: string,
    retryAfter: number | null = null,
    status: number | null = null,
  ) {
    super(message)
    this.name = 'IssueApiError'
    this.kind = kind
    this.retryAfter = retryAfter
    this.status = status
  }
}

/** The result of validating a token before storing it. Shared by both providers
 *  so the settings page can treat them identically. */
export interface TokenCheck {
  ok: boolean
  name?: string
  /** Why it failed, for the screen to word: the service refused the token,
   *  answered something that is no answer to the question, or the account
   *  the token was to be kept in is signed out. */
  reason?: 'rejected' | 'unexpected' | 'signedOut' | 'outdatedAccount'
  /** What went wrong in words that came from elsewhere (a network error, the
   *  service's own message), when there is no `reason`. */
  message?: string
}

/** Lets tests supply fakes; the app provides the real ones in IssuesView. */
export const issueProvidersKey: InjectionKey<Record<IssueSource, IssueProvider>> =
  Symbol('issueProviders')

/** The link a task stores for an issue: the provider's key, plus what a badge
 *  needs to show it and open it — all known, since the issue was fetched. */
export function toTaskLink(
  issue: ExternalIssue,
): Required<NewTaskLink> & { identifier: string; url: string } {
  return {
    source: issue.source,
    externalId: issue.externalId,
    identifier: issue.identifier,
    url: issue.url,
    status: issue.status,
    statusName: issue.stateName,
  }
}

/** `value` comes straight off a query string, so it may be anything. */
export function isIssueSource(value: unknown): value is IssueSource {
  return typeof value === 'string' && (ISSUE_SOURCES as readonly string[]).includes(value)
}
