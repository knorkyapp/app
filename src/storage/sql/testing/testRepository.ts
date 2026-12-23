import type { TimeEntry } from '@/domain/types'
import type { Clock, IdGen, Repository, SeedAgentWork } from '../../Repository'
import { createSqlAdapter } from '../sqlAdapter'
import { openNodeDatabase, type NodeDatabase } from './nodeExecutor'

/**
 * The SQL repository on a fresh in-memory database, plus the same two test
 * seams the memory adapter offers, so one test can run against both.
 */
export type TestSqlRepository = Repository & {
  /** A running entry with a NULL owner (and so no heartbeat), as written before
   *  entries had owners. */
  setEntryOwner(id: string, owner: string | null): Promise<TimeEntry>
  /** A heartbeat no product path writes directly. */
  setEntryHeartbeat(id: string, heartbeatAt: string): Promise<TimeEntry>
  /** Any type string, as a newer app might have synced. */
  setTaskType(id: string, taskType: string): Promise<void>
  /** Puts agent work in: only the server writes it in the product. */
  seedAgentWork(rows: SeedAgentWork[]): Promise<void>
  /** The raw database, to look at or set up rows directly. */
  database: NodeDatabase['db']
}

export function createTestSqlRepository(
  deps: { clock?: Clock; ids?: IdGen } = {},
): TestSqlRepository {
  const node = openNodeDatabase()
  const repo = createSqlAdapter(
    node.executor,
    {
      wipeAllData: async () => {
        throw new Error('wipeAllData is the host’s, not the SQL layer’s')
      },
      rebuildDatabase: async () => {
        throw new Error('rebuildDatabase is the host’s, not the SQL layer’s')
      },
    },
    deps,
  )
  const entry = async (id: string): Promise<TimeEntry> => {
    const found = (await repo.getRunningEntries()).find((e) => e.id === id)
    if (!found) throw new Error(`entry ${id} not found`)
    return found
  }
  return {
    ...repo,
    database: node.db,
    async setEntryOwner(id, owner) {
      node.db
        .prepare(
          `UPDATE time_entries SET owner_device_id = ?,
           heartbeat_at = CASE WHEN ? IS NULL THEN NULL ELSE heartbeat_at END WHERE id = ?`,
        )
        .run(owner, owner, id)
      return entry(id)
    },
    async seedAgentWork(rows) {
      const insert = node.db.prepare(
        `INSERT INTO agent_work (id, agent, session_id, day, task_id, project_id, model,
           started_at, last_at, work_ms, turns, input_tokens, output_tokens,
           cache_read_tokens, cache_write_tokens, created_at, updated_at, deleted_at,
           working_until)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      for (const r of rows) {
        insert.run(
          r.id,
          r.agent,
          r.sessionId,
          r.day,
          r.taskId,
          r.projectId,
          r.model,
          r.startedAt,
          r.lastAt,
          r.workMs,
          r.turns,
          r.inputTokens,
          r.outputTokens,
          r.cacheReadTokens,
          r.cacheWriteTokens,
          r.startedAt,
          r.lastAt,
          r.deletedAt ?? null,
          r.workingUntil ?? null,
        )
      }
    },
    async setTaskType(id, taskType) {
      node.db.prepare('UPDATE tasks SET task_type = ? WHERE id = ?').run(taskType, id)
    },
    async setEntryHeartbeat(id, heartbeatAt) {
      node.db.prepare('UPDATE time_entries SET heartbeat_at = ? WHERE id = ?').run(heartbeatAt, id)
      return entry(id)
    },
  }
}
