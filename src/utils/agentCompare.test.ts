// @vitest-environment node
import { describe, it, expect } from 'vitest'
import type { AgentWork } from '../domain/types'
import { compareAgentWork } from './agentCompare'

const M = 60_000
const NOVEMBER = { from: '2026-11-01', to: '2026-11-30' }

const row = (agent: string, day: string, minutes: number): AgentWork => ({
  id: `${agent}-${day}-${minutes}`,
  agent,
  sessionId: 's',
  day,
  taskId: 't',
  projectId: null,
  model: '',
  startedAt: `${day}T09:00:00.000Z`,
  lastAt: `${day}T10:00:00.000Z`,
  workMs: minutes * M,
  turns: 1,
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
})

describe('compareAgentWork', () => {
  it('splits your time and each agent time into this month and the total', () => {
    const c = compareAgentWork(
      [
        row('claude-code', '2026-10-28', 650),
        row('claude-code', '2026-11-03', 100),
        row('codex', '2026-11-10', 25),
      ],
      [
        { day: '2026-10-28', ms: 60 * M },
        { day: '2026-11-10', ms: 180 * M },
      ],
      NOVEMBER,
    )
    expect(c.agents).toEqual(['claude-code', 'codex'])
    expect(c.total).toEqual({
      youMs: 240 * M,
      agents: [
        { agent: 'claude-code', ms: 750 * M },
        { agent: 'codex', ms: 25 * M },
      ],
      agentMs: 775 * M,
    })
    expect(c.month).toEqual({
      youMs: 180 * M,
      agents: [
        { agent: 'claude-code', ms: 100 * M },
        { agent: 'codex', ms: 25 * M },
      ],
      agentMs: 125 * M,
    })
    expect(c.monthDiffers).toBe(true)
    expect(c.scaleMs).toBe(775 * M)
    expect(c.ratio).toBeCloseTo(775 / 240)
  })

  it('says when this month holds everything, so it need not be shown twice', () => {
    const c = compareAgentWork(
      [row('codex', '2026-11-10', 25)],
      [{ day: '2026-11-11', ms: 30 * M }],
      NOVEMBER,
    )
    expect(c.monthDiffers).toBe(false)
    expect(c.scaleMs).toBe(30 * M)
  })

  it('has no ratio without time of yours', () => {
    const c = compareAgentWork([row('codex', '2026-11-10', 25)], [], NOVEMBER)
    expect(c.ratio).toBeNull()
    expect(c.total.youMs).toBe(0)
  })

  it('orders the agents by their total time, then by name', () => {
    const c = compareAgentWork(
      [
        row('zed', '2026-11-01', 10),
        row('codex', '2026-11-01', 10),
        row('claude-code', '2026-10-01', 30),
      ],
      [],
      NOVEMBER,
    )
    expect(c.agents).toEqual(['claude-code', 'codex', 'zed'])
    // an agent with no time this month keeps its place, at 0
    expect(c.month.agents[0]).toEqual({ agent: 'claude-code', ms: 0 })
  })
})
