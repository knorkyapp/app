// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { githubState, githubStatus, linearStatus } from './issueStatus'

describe('linearStatus', () => {
  it('places every workflow-state type, and nothing it does not know', () => {
    expect(
      ['triage', 'backlog', 'unstarted', 'started', 'completed', 'canceled', 'duplicate'].map(
        linearStatus,
      ),
    ).toEqual(['backlog', 'backlog', 'todo', 'inProgress', 'done', 'canceled', 'canceled'])
    expect(linearStatus('later')).toBeNull()
    expect(linearStatus(null)).toBeNull()
  })
})

describe('githubState and githubStatus', () => {
  const pr = { pull_request: { merged_at: null } }
  it.each([
    [{ state: 'open' }, 'open', 'todo'],
    [{ state: 'closed', state_reason: 'completed' }, 'closed', 'done'],
    [{ state: 'closed', state_reason: 'not_planned' }, 'notPlanned', 'canceled'],
    [{ state: 'closed', state_reason: 'duplicate' }, 'notPlanned', 'canceled'],
    [{ state: 'open', ...pr }, 'open', 'inProgress'],
    [{ state: 'open', draft: true, ...pr }, 'draft', 'inProgress'],
    [{ state: 'closed', pull_request: { merged_at: '2026-10-01T00:00:00Z' } }, 'merged', 'done'],
    [{ state: 'closed', ...pr }, 'notPlanned', 'canceled'],
  ])('%o is %s, %s', (node, state, status) => {
    expect(githubState(node)).toBe(state)
    expect(githubStatus(node)).toBe(status)
  })
})
