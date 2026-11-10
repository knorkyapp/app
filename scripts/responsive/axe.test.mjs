import { describe, it, expect } from 'vitest'
import { isBlocking, summarize } from './axe.mjs'

describe('axe summary', () => {
  it('counts the nodes of each violation', () => {
    const out = summarize([
      { id: 'label', impact: 'critical', help: 'Needs a label', nodes: [{}, {}] },
    ])
    expect(out).toEqual([{ id: 'label', impact: 'critical', nodes: 2, help: 'Needs a label' }])
  })

  it('fails only critical and serious violations', () => {
    expect(isBlocking({ impact: 'critical' })).toBe(true)
    expect(isBlocking({ impact: 'serious' })).toBe(true)
    expect(isBlocking({ impact: 'moderate' })).toBe(false)
    expect(isBlocking({ impact: 'minor' })).toBe(false)
  })
})
