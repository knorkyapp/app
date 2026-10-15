import type { IssueStatus } from '@/storage/Repository'

export type { IssueStatus }

/**
 * Linear's workflow-state `type`, the stable machine value under whatever a
 * workspace names its columns. `duplicate` is a way of being canceled. An
 * unknown type (one Linear adds later) reads as nothing rather than a guess.
 */
export function linearStatus(type: string | null | undefined): IssueStatus | null {
  switch (type) {
    case 'triage':
    case 'backlog':
      return 'backlog'
    case 'unstarted':
      return 'todo'
    case 'started':
      return 'inProgress'
    case 'completed':
      return 'done'
    case 'canceled':
    case 'duplicate':
      return 'canceled'
    default:
      return null
  }
}

/**
 * GitHub's states, as the app names them: machine values, so the screen
 * translates them (`issueState.github.*`). Linear's names are the
 * workspace's own words and are shown as they are.
 */
export type GithubState = 'open' | 'draft' | 'closed' | 'merged' | 'notPlanned'

export const GITHUB_STATES: readonly GithubState[] = [
  'open',
  'draft',
  'closed',
  'merged',
  'notPlanned',
] as const

/** What a GitHub issue or pull request payload says about its state. */
export interface GithubStateFields {
  state: string
  state_reason?: string | null
  draft?: boolean
  pull_request?: { merged_at: string | null } | null
}

export function githubState(node: GithubStateFields): GithubState {
  if (node.pull_request?.merged_at) return 'merged'
  if (node.state === 'closed') {
    // a pull request closed unmerged was not done either
    if (node.pull_request) return 'notPlanned'
    return node.state_reason === 'not_planned' || node.state_reason === 'duplicate'
      ? 'notPlanned'
      : 'closed'
  }
  if (node.draft) return 'draft'
  return 'open'
}

/** An open pull request is work under way; an open issue is still to do. */
export function githubStatus(node: GithubStateFields): IssueStatus {
  switch (githubState(node)) {
    case 'merged':
    case 'closed':
      return 'done'
    case 'notPlanned':
      return 'canceled'
    case 'draft':
      return 'inProgress'
    case 'open':
      return node.pull_request ? 'inProgress' : 'todo'
  }
}

export function isGithubState(value: unknown): value is GithubState {
  return typeof value === 'string' && (GITHUB_STATES as readonly string[]).includes(value)
}
