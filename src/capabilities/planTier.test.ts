// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { NO_LIMITS } from './accountAnswer'
import { planTier } from './planTier'

const plan = (limits: Partial<typeof NO_LIMITS>, features: string[]) =>
  planTier({ version: 1, label: 'Any name', limits: { ...NO_LIMITS, ...limits }, features })

describe('planTier', () => {
  it('tells plans apart by what they allow', () => {
    expect(plan({ clients: 1 }, ['api'])).toBe('limited')
    expect(plan({}, ['api'])).toBe('full')
    expect(plan({}, ['api', 'client-share'])).toBe('sharing')
  })

  /** A limit of none is still a limit. */
  it('counts a limit of zero', () => {
    expect(plan({ tasks: 0 }, [])).toBe('limited')
  })
})
