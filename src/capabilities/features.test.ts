// @vitest-environment node
import { describe, it, expect } from 'vitest'
import type { AccountAnswer } from './accountAnswer'
import { NO_LIMITS } from './accountAnswer'
import { hasFeature } from './features'

const answer = (features: string[]): AccountAnswer => ({
  capabilities: { version: 1, label: 'Pro', limits: NO_LIMITS, features },
  upgradeUrl: null,
  manageUrl: null,
  canDeleteAccount: false,
})

describe('hasFeature', () => {
  it('is true for a feature the account lists', () => {
    expect(hasFeature(answer(['client-share', 'ai-chat']), 'ai-chat')).toBe(true)
  })

  it('is false for a feature the account does not list', () => {
    expect(hasFeature(answer(['client-share', 'api']), 'ai-chat')).toBe(false)
    expect(hasFeature(answer([]), 'ai-chat')).toBe(false)
  })

  it('limits nothing without an answer, as the plan’s limits do', () => {
    expect(hasFeature(null, 'ai-chat')).toBe(true)
  })
})
