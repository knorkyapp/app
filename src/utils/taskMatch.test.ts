// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { matchesTaskQuery } from './taskMatch'

const issue = { identifier: 'ENG-214' }

describe('matchesTaskQuery', () => {
  it('matches the title, ignoring case', () => {
    expect(matchesTaskQuery('Build login page', [], 'LOGIN')).toBe(true)
    expect(matchesTaskQuery('Build login page', [], 'navbar')).toBe(false)
  })

  it('matches the linked issue identifier, whole or in part', () => {
    expect(matchesTaskQuery('Fix login flow', [issue], 'eng-214')).toBe(true)
    expect(matchesTaskQuery('Fix login flow', [issue], '214')).toBe(true)
    expect(matchesTaskQuery('Fix login flow', [issue], 'eng-9')).toBe(false)
  })

  it('matches either issue of a task linked in both trackers', () => {
    const both = [issue, { identifier: 'web#42' }]
    expect(matchesTaskQuery('Fix login flow', both, 'web#42')).toBe(true)
    expect(matchesTaskQuery('Fix login flow', both, 'eng-214')).toBe(true)
  })

  it('has nothing to match on the issue side without a link', () => {
    expect(matchesTaskQuery('Fix login flow', [], '214')).toBe(false)
  })

  it('treats an empty or blank query as "everything"', () => {
    expect(matchesTaskQuery('Anything', [], '')).toBe(true)
    expect(matchesTaskQuery('Anything', [], '   ')).toBe(true)
  })
})
