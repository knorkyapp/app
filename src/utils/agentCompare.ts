import type { AgentWork } from '../domain/types'

/** One agent's time in a period. */
export interface AgentShare {
  agent: string
  ms: number
}

/** Your time and the agents' time on a task in one period. */
export interface CompareGroup {
  youMs: number
  /** Every agent of the task, in the order of `AgentCompare.agents`. */
  agents: AgentShare[]
  agentMs: number
}

export interface AgentCompare {
  /** The agents, most time in total first: the order their colours follow. */
  agents: string[]
  month: CompareGroup
  total: CompareGroup
  /** False when everything happened this month: the month says nothing new. */
  monthDiffers: boolean
  /** The longest bar's time: every bar is drawn as a share of it. */
  scaleMs: number
  /** The agents' total time per hour of yours; null without time of yours. */
  ratio: number | null
}

/** A piece of your tracked time on the task, on its local day (YYYY-MM-DD). */
export interface YourTime {
  day: string
  ms: number
}

function group(rows: AgentWork[], you: YourTime[], agents: string[]): CompareGroup {
  const shares = agents.map((agent) => ({
    agent,
    ms: rows.filter((r) => r.agent === agent).reduce((sum, r) => sum + r.workMs, 0),
  }))
  return {
    youMs: you.reduce((sum, y) => sum + y.ms, 0),
    agents: shares,
    agentMs: shares.reduce((sum, s) => sum + s.ms, 0),
  }
}

/**
 * Your time next to the coding agents' time on one task, this month (`month`,
 * first and last day, inclusive) and in total. Never adds the two together:
 * the agents' time is not yours.
 */
export function compareAgentWork(
  rows: AgentWork[],
  you: YourTime[],
  month: { from: string; to: string },
): AgentCompare {
  const totals = new Map<string, number>()
  for (const r of rows) totals.set(r.agent, (totals.get(r.agent) ?? 0) + r.workMs)
  const agents = [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([a]) => a)

  const inMonth = (day: string) => day >= month.from && day <= month.to
  const total = group(rows, you, agents)
  const monthGroup = group(
    rows.filter((r) => inMonth(r.day)),
    you.filter((y) => inMonth(y.day)),
    agents,
  )
  return {
    agents,
    month: monthGroup,
    total,
    monthDiffers: monthGroup.youMs !== total.youMs || monthGroup.agentMs !== total.agentMs,
    scaleMs: Math.max(total.youMs, total.agentMs),
    ratio: total.youMs > 0 ? total.agentMs / total.youMs : null,
  }
}
