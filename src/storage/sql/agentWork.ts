// Agent work: coding agents' time and tokens. The server writes these rows and
// sync brings them here; the app only reads them, and never counts them as the
// person's working time.

import type { AgentWork } from '@/domain/types'
import type { SqlRow } from './executor'
import { num, optStr, str, type SqlContext } from './common'

const ORDER = 'ORDER BY day, agent, id'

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
    `SELECT * FROM agent_work WHERE deleted_at IS NULL AND day BETWEEN ? AND ? ${ORDER}`,
    [fromDay, toDay],
  )
  return rows.map(mapAgentWork)
}

export async function listAgentWorkForTask(ctx: SqlContext, taskId: string): Promise<AgentWork[]> {
  const rows = await ctx.db.all(
    `SELECT * FROM agent_work WHERE deleted_at IS NULL AND task_id = ? ${ORDER}`,
    [taskId],
  )
  return rows.map(mapAgentWork)
}
