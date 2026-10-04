import type { TimeEntry } from '@/domain/types'
import type { Clock, IdGen, Repository } from '../../Repository'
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
    async setEntryHeartbeat(id, heartbeatAt) {
      node.db.prepare('UPDATE time_entries SET heartbeat_at = ? WHERE id = ?').run(heartbeatAt, id)
      return entry(id)
    },
  }
}
