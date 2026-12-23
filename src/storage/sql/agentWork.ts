// Agent work: coding agents' time and tokens. The server writes these rows and
// sync brings them here; the app only reads them, and never counts them as the
// person's working time.

import type { AgentAtWork, AgentWork } from '@/domain/types'
import type { SqlRow } from './executor'
import { num, optStr, str, type SqlContext } from './common'

const ORDER = 'ORDER BY day, agent, id'
/** Not a first turn still under way: its row has nothing to count yet. */
const COUNTED = 'deleted_at IS NULL AND (work_ms > 0 OR turns > 0)'

function mapAgentWork(row: SqlRow): AgentWork {
  return {
    id: str(row, 'id'),
    agent: str(row, 'agent'),
    sessionId: str(row, 'session_id'),
    day: str(row, 'day'),
    taskId: optStr(row, 'task_id'),
    projectId: optStr(row, 'project_id'),
    model: str(row, 'model'),
    startedAt: str(row, 'started_at'),
    lastAt: str(row, 'last_at'),
    workMs: num(row, 'work_ms'),
    turns: num(row, 'turns'),
    inputTokens: num(row, 'input_tokens'),
    outputTokens: num(row, 'output_tokens'),
    cacheReadTokens: num(row, 'cache_read_tokens'),
    cacheWriteTokens: num(row, 'cache_write_tokens'),
  }
}

export async function listAgentWork(
  ctx: SqlContext,
  fromDay: string,
  toDay: string,
): Promise<AgentWork[]> {
  const rows = await ctx.db.all(
    `SELECT * FROM agent_work WHERE ${COUNTED} AND day BETWEEN ? AND ? ${ORDER}`,
    [fromDay, toDay],
  )
  return rows.map(mapAgentWork)
}

export async function listAgentWorkForTask(ctx: SqlContext, taskId: string): Promise<AgentWork[]> {
  const rows = await ctx.db.all(
    `SELECT * FROM agent_work WHERE ${COUNTED} AND task_id = ? ${ORDER}`,
    [taskId],
  )
  return rows.map(mapAgentWork)
}

export async function listAgentsAtWork(ctx: SqlContext, now: string): Promise<AgentAtWork[]> {
  // both are UTC with milliseconds, so they compare as text
  const rows = await ctx.db.all(
    `SELECT task_id, agent, max(working_until) AS working_until FROM agent_work
     WHERE deleted_at IS NULL AND task_id IS NOT NULL AND working_until > ?
     GROUP BY task_id, agent ORDER BY task_id, agent`,
    [now],
  )
  return rows.map((row) => ({
    taskId: str(row, 'task_id'),
    agent: str(row, 'agent'),
    workingUntil: str(row, 'working_until'),
  }))
}
