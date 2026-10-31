import type { AgentWork } from '../domain/types'
import { priceOf } from '../config/modelPrices'

export interface AgentTotals {
  workMs: number
  turns: number
  /** All four token counts. */
  tokens: number
  /** Sum over the priced rows; null when no row is priced. */
  costUsd: number | null
  /** Tokens of the rows whose model has no price. */
  unpricedTokens: number
}

const PER_MILLION = 1_000_000

function tokensOf(row: AgentWork): number {
  return row.inputTokens + row.outputTokens + row.cacheReadTokens + row.cacheWriteTokens
}

/** Cost in USD, or null when the row's model has no price. */
export function costOf(row: AgentWork): number | null {
  const price = priceOf(row.model)
  if (!price) return null
  return (
    (row.inputTokens * price.input +
      row.outputTokens * price.output +
      row.cacheReadTokens * price.cacheRead +
      row.cacheWriteTokens * price.cacheWrite) /
    PER_MILLION
  )
}

export function sumAgentWork(rows: AgentWork[]): AgentTotals {
  return rows.reduce<AgentTotals>(
    (acc, row) => {
      const cost = costOf(row)
      const tokens = tokensOf(row)
      return {
        workMs: acc.workMs + row.workMs,
        turns: acc.turns + row.turns,
        tokens: acc.tokens + tokens,
        costUsd: cost === null ? acc.costUsd : (acc.costUsd ?? 0) + cost,
        unpricedTokens: acc.unpricedTokens + (cost === null ? tokens : 0),
      }
    },
    { workMs: 0, turns: 0, tokens: 0, costUsd: null, unpricedTokens: 0 },
  )
}

export function byAgent(rows: AgentWork[]): Map<string, AgentTotals> {
  const groups = new Map<string, AgentWork[]>()
  for (const row of rows) groups.set(row.agent, [...(groups.get(row.agent) ?? []), row])
  return new Map([...groups].map(([agent, list]) => [agent, sumAgentWork(list)]))
}

const LABELS: Record<string, string> = { 'claude-code': 'Claude Code', codex: 'Codex' }

/** Display name of an agent key; an unknown key is shown as it is. */
export function agentLabel(agent: string): string {
  return LABELS[agent] ?? agent
}
