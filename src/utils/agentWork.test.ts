// @vitest-environment node
import { describe, it, expect } from 'vitest'
import type { AgentWork } from '../domain/types'
import { priceOf } from '../config/modelPrices'
import { agentLabel, byAgent, costOf, sumAgentWork } from './agentWork'

function row(over: Partial<AgentWork> = {}): AgentWork {
  return {
    id: 'r1',
    agent: 'claude-code',
    sessionId: 's1',
    day: '2026-10-30',
    taskId: null,
    projectId: null,
    model: 'claude-opus-5-5-20261001',
    startedAt: '2026-10-30T08:00:00.000Z',
    lastAt: '2026-10-30T08:10:00.000Z',
    workMs: 60_000,
    turns: 2,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    ...over,
  }
}

describe('priceOf', () => {
  it('picks the longest matching prefix', () => {
    expect(priceOf('claude-opus-5-5-x')).toBe(priceOf('claude-opus-5-5'))
    expect(priceOf('claude-opus-5-5')).not.toBe(priceOf('claude-opus-5'))
    expect(priceOf('gpt-9')).toBeNull()
  })
})

describe('costOf', () => {
  it('prices a million input tokens at the input rate', () => {
    const price = priceOf('claude-opus-5-5')!
    expect(costOf(row({ inputTokens: 1_000_000 }))).toBeCloseTo(price.input)
  })
  it('prices every kind of token at its own rate', () => {
    const p = priceOf('claude-opus-5-5')!
    const c = costOf(
      row({ inputTokens: 1e6, outputTokens: 1e6, cacheReadTokens: 1e6, cacheWriteTokens: 1e6 }),
    )
    expect(c).toBeCloseTo(p.input + p.output + p.cacheRead + p.cacheWrite)
  })
  it('is null for a model without a price', () => {
    expect(costOf(row({ model: 'gpt-9', inputTokens: 5 }))).toBeNull()
  })
})

describe('sumAgentWork', () => {
  const priced = row({ inputTokens: 1_000_000, outputTokens: 10, workMs: 1000, turns: 1 })
  const gpt9 = row({
    id: 'r2',
    model: 'gpt-9',
    inputTokens: 7,
    cacheReadTokens: 3,
    workMs: 500,
    turns: 4,
  })

  it('is all zero with a null cost for no rows', () => {
    expect(sumAgentWork([])).toEqual({
      workMs: 0,
      turns: 0,
      tokens: 0,
      costUsd: null,
      unpricedTokens: 0,
    })
  })
  it('counts unpriced rows in tokens but not in the cost', () => {
    const t = sumAgentWork([priced, gpt9])
    expect(t.costUsd).toBeCloseTo(costOf(priced)!)
    expect(t.unpricedTokens).toBe(10)
    expect(t.tokens).toBe(1_000_010 + 10)
    expect(t.workMs).toBe(1500)
    expect(t.turns).toBe(5)
  })
  it('has a null cost when no row is priced', () => {
    const t = sumAgentWork([gpt9])
    expect(t.costUsd).toBeNull()
    expect(t.unpricedTokens).toBe(10)
  })
})

describe('byAgent', () => {
  it('groups rows per agent', () => {
    const m = byAgent([
      row({ workMs: 1 }),
      row({ id: 'r2', workMs: 2 }),
      row({ id: 'r3', agent: 'codex', workMs: 4 }),
    ])
    expect([...m.keys()].sort()).toEqual(['claude-code', 'codex'])
    expect(m.get('claude-code')!.workMs).toBe(3)
    expect(m.get('codex')!.workMs).toBe(4)
  })
})

describe('agentLabel', () => {
  it('names known agents and passes others through', () => {
    expect(agentLabel('claude-code')).toBe('Claude Code')
    expect(agentLabel('codex')).toBe('Codex')
    expect(agentLabel('cursor')).toBe('cursor')
  })
})
