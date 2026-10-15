import {
  type ExternalIssue,
  IssueApiError,
  type IssueProvider,
  type SuggestOptions,
  type TokenCheck,
} from './types'
import { type Transport, type TransportResponse, tauriTransport } from '@/integrations/transport'
import {
  eitherLinearAccess,
  keychainLinearAccess,
  LINEAR_ACCOUNT,
  LINEAR_ENDPOINT,
  type LinearAccess,
} from './linearAccess'
import { accountLinearAccess } from './accountLinearAccess'
import { tokensOnlyInAccount } from '@/integrations/accountKeys'
import { linearStatus } from './issueStatus'

export { LINEAR_ACCOUNT, LINEAR_ENDPOINT }
/** Where the key in the settings field comes from — beside the account it is
 *  stored under, so the two cannot describe different things. */
export const LINEAR_TOKEN_URL = 'https://linear.app/settings/api'

export type { Transport }

// searchIssues does full-text + vector search across title, description and
// comments (and matches identifiers like "ENG-214"), where an
// issues(filter: { title: { containsIgnoreCase } }) query would only match
// substrings of the title. Checked against Linear's published SDK schema
// (packages/sdk/src/schema.graphql in linear/linear): `searchIssues` is the
// current field, and the older `issueSearch` is deprecated.
const SEARCH_QUERY = `
  query SearchIssues($term: String!) {
    searchIssues(term: $term, first: 25) {
      nodes { id identifier title url state { name type } }
    }
  }`

// The panel's default list. Two shapes rather than one: `viewer.assignedIssues`
// keys "mine" off the API key itself, so no configured user id is needed, while
// the plain `issues` root covers everyone. The filter travels as a *variable* in
// both, so toggling it never rebuilds the query string.
const ASSIGNED_QUERY = `
  query AssignedIssues($filter: IssueFilter) {
    viewer {
      assignedIssues(first: 25, orderBy: updatedAt, filter: $filter) {
        nodes { id identifier title url state { name type } }
      }
    }
  }`

const ALL_QUERY = `
  query RecentIssues($filter: IssueFilter) {
    issues(first: 25, orderBy: updatedAt, filter: $filter) {
      nodes { id identifier title url state { name type } }
    }
  }`

// Linear's state `type` is the stable machine value (triage/backlog/unstarted/
// started/completed/canceled) — filtering on it rather than on a state *name*
// keeps this working across workspaces that rename their columns.
const OPEN_ONLY_FILTER = { state: { type: { nin: ['completed', 'canceled'] } } }

// The detail view's fields — deliberately a short list. Everything here is
// something the panel actually renders; anything else is a round trip for
// nothing.
const ISSUE_QUERY = `
  query Issue($id: String!) {
    issue(id: $id) {
      id identifier title url description priorityLabel updatedAt
      state { name type }
      assignee { displayName }
      team { name }
      labels { nodes { name } }
    }
  }`

interface LinearNode {
  id: string
  identifier: string
  title: string
  url: string
  state: { name: string; type?: string | null } | null
}

interface LinearIssueNode extends LinearNode {
  description: string | null
  priorityLabel: string | null
  updatedAt: string | null
  assignee: { displayName: string } | null
  team: { name: string } | null
  labels: { nodes: { name: string }[] } | null
}

function toIssue(node: LinearNode): ExternalIssue {
  return {
    source: 'linear',
    externalId: node.id,
    identifier: node.identifier,
    title: node.title,
    url: node.url,
    stateName: node.state?.name ?? null,
    status: linearStatus(node.state?.type),
    // Linear has no second kind: a pull request lives in GitHub, not here.
    kind: 'issue',
  }
}

/** Post one GraphQL document and hand back its `data`, with every failure mode
 *  Linear can produce already normalised into an IssueApiError. Shared by both
 *  queries so a change to the rate-limit or auth handling can't drift apart. */
export async function execute<T>(
  access: LinearAccess,
  query: string,
  variables: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T | undefined> {
  let response
  try {
    response = await access.send(JSON.stringify({ query, variables }), signal)
  } catch (err) {
    // The real @tauri-apps/plugin-http transport does not throw a DOMException on
    // cancellation — it throws a bare Error('Request cancelled'), and a mid-flight
    // rejection can even surface as a raw Rust error string. Checking the error's
    // shape is therefore not reliable; the caller owns `signal`, so its `aborted`
    // flag is the one thing that is true regardless of transport.
    if (signal?.aborted) throw err
    if (err instanceof IssueApiError) throw err
    throw new IssueApiError('network', (err as Error).message)
  }

  if (response.status === 401 || response.status === 403) {
    throw new IssueApiError('auth', 'Linear rejected the token')
  }
  if (response.status === 429) {
    // Headers.get() returns null when absent, and Number(null) is 0 (not NaN) —
    // check for a present header explicitly so "unknown" doesn't become "retry now"
    const resetHeader = response.headers.get('x-ratelimit-requests-reset')
    const resetAtMs = resetHeader === null ? null : Number(resetHeader)
    // The header is an absolute Unix timestamp in *milliseconds*, not a duration —
    // convert to a remaining-seconds delta from now. Clamped at 0 so clock skew or
    // a slow round trip (the timestamp is already in the past by the time we read
    // it) never produces a negative "try again in -3s".
    const retryAfter =
      resetAtMs !== null && Number.isFinite(resetAtMs)
        ? Math.max(0, Math.round((resetAtMs - Date.now()) / 1000))
        : null
    throw new IssueApiError('rateLimit', 'Linear rate limit reached', retryAfter)
  }
  if (!response.ok) throw new IssueApiError('api', `Linear returned ${response.status}`)

  // GraphQL reports failures with HTTP 200 and an errors array, so `ok` is not enough
  const body = (await response.json()) as { data?: T; errors?: { message: string }[] }
  if (body.errors?.length) throw new IssueApiError('api', body.errors[0].message)
  return body.data
}

/**
 * Linear with the key the desktop keychain holds, else the one kept in the
 * account on our server — in the browser, only that one. A `transport` given
 * means the keychain path over it.
 */
export function createLinearProvider(transport?: Transport): IssueProvider {
  return createLinearProviderOver(linearAccess(transport))
}

/** This platform's way to Linear, as `createLinearProvider` chooses it. */
export function linearAccess(transport?: Transport): LinearAccess {
  if (transport) return keychainLinearAccess(transport)
  if (tokensOnlyInAccount()) return accountLinearAccess()
  return eitherLinearAccess(keychainLinearAccess(tauriTransport), accountLinearAccess())
}

export function createLinearProviderOver(access: LinearAccess): IssueProvider {
  return {
    id: 'linear',

    // The token is the whole of Linear's configuration: the key itself carries
    // the workspace, so there is no scope left to ask for.
    async configuration() {
      return (await access.hasKey()) ? 'ready' : 'noToken'
    },

    async search(query: string, signal?: AbortSignal) {
      const data = await execute<{ searchIssues?: { nodes?: LinearNode[] } }>(
        access,
        SEARCH_QUERY,
        { term: query },
        signal,
      )
      return (data?.searchIssues?.nodes ?? []).map(toIssue)
    },

    async suggest(options: SuggestOptions, signal?: AbortSignal) {
      // null, not {}: an empty IssueFilter object is still a filter to Linear,
      // whereas a null one means "unfiltered"
      const variables = { filter: options.openOnly ? OPEN_ONLY_FILTER : null }

      if (options.assignedToMe) {
        const data = await execute<{ viewer?: { assignedIssues?: { nodes?: LinearNode[] } } }>(
          access,
          ASSIGNED_QUERY,
          variables,
          signal,
        )
        return (data?.viewer?.assignedIssues?.nodes ?? []).map(toIssue)
      }

      const data = await execute<{ issues?: { nodes?: LinearNode[] } }>(
        access,
        ALL_QUERY,
        variables,
        signal,
      )
      return (data?.issues?.nodes ?? []).map(toIssue)
    },

    // searchIssues matches identifiers as well as text, so the same query the
    // panel's box uses finds "ENG-555" — but it also returns everything that
    // merely mentions it. Only an exact identifier is the issue that was named.
    async resolve(reference: string, signal?: AbortSignal) {
      const term = reference.trim()
      if (!term) return []
      const data = await execute<{ searchIssues?: { nodes?: LinearNode[] } }>(
        access,
        SEARCH_QUERY,
        { term },
        signal,
      )
      const wanted = term.toLowerCase()
      return (data?.searchIssues?.nodes ?? [])
        .map(toIssue)
        .filter((issue) => issue.identifier.toLowerCase() === wanted)
    },

    async get(externalId: string, signal?: AbortSignal) {
      const data = await execute<{ issue?: LinearIssueNode | null }>(
        access,
        ISSUE_QUERY,
        { id: externalId },
        signal,
      )
      const node = data?.issue
      if (!node) return null
      return {
        ...toIssue(node),
        description: node.description ?? null,
        assigneeName: node.assignee?.displayName ?? null,
        teamName: node.team?.name ?? null,
        priorityLabel: node.priorityLabel ?? null,
        labels: node.labels?.nodes.map((l) => l.name) ?? [],
        updatedAt: node.updatedAt ?? null,
      }
    },
  }
}

/** Who Linear says a key belongs to: the check every key passes before it
 *  is stored, and again on "Test". */
export const VIEWER_QUERY = JSON.stringify({ query: '{ viewer { id name } }' })

/** Validate a token before storing it: an unvalidated key produces a panel
 *  that silently returns nothing. Takes the token directly — it is not stored yet. */
export async function verifyToken(
  token: string,
  transport: Transport = tauriTransport,
): Promise<TokenCheck> {
  try {
    const response = await transport(LINEAR_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: token },
      body: VIEWER_QUERY,
    })
    return await readViewer(response)
  } catch (err) {
    return { ok: false, message: (err as Error).message }
  }
}

/** Linear's answer to `VIEWER_QUERY`, as a check. */
export async function readViewer(response: TransportResponse): Promise<TokenCheck> {
  if (response.status === 401 || response.status === 403) {
    return { ok: false, reason: 'rejected' }
  }
  const body = (await response.json()) as {
    data?: { viewer?: { name: string } }
    errors?: { message: string }[]
  } | null
  if (body?.errors?.length) return { ok: false, message: body.errors[0].message }
  if (!body?.data?.viewer) return { ok: false, reason: 'unexpected' }
  return { ok: true, name: body.data.viewer.name }
}
