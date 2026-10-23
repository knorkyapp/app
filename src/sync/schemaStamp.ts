import { pendingEntries, clearServerState, NOT_SENT } from './queue'
import { recordWithSnapshots, snapshotRow } from './rejections'
import { rebuildTables } from './rebuild'
import { schemaStatements } from './schemaSql'
import { getOptional, type SyncSql } from './sql'
import { readExistingColumns } from './tables'

/**
 * The browser's database has no migrations: `schema.sql` creates its tables
 * only where they are missing, so a changed table would keep its old shape.
 * Its rows are a synced copy of the account, though, so the cure is to build
 * the tables afresh and download everything again. This stamp is how the app
 * notices: the database records a fingerprint of the `schema.sql` that built
 * it. (The desktop migrates instead: `src-tauri/migrations/`.)
 */

/** Why a change was kept rather than uploaded: the tables were rebuilt for a new schema. */
export const SCHEMA_UPDATE_REASON = 'schema-update'

/** The not-saved list's columns a rebuild carries over, its own id aside. */
const REJECTION_COLUMNS = [
  'table_name',
  'row_id',
  'op',
  'data',
  'local_row',
  'code',
  'reason',
  'rejected_at',
] as const

export type SchemaCheck = 'fresh' | 'current' | 'outdated'

/**
 * A fingerprint of the statements, comments left out, so editing a comment
 * does not send every browser to download everything again. cyrb53: small,
 * fast, and plenty for telling two editions of one file apart.
 */
export function schemaFingerprint(sql?: string): string {
  const text = schemaStatements(sql).join(';\n')
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16)
}

/** Fresh (no app tables yet), current (stamped from this schema) or outdated. */
export async function checkSchema(db: SyncSql): Promise<SchemaCheck> {
  const tables = await db.getAll<{ name: string }>(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('clients', 'local_schema')",
  )
  const names = new Set(tables.map((t) => t.name))
  if (!names.has('clients')) return 'fresh'
  if (!names.has('local_schema')) return 'outdated'
  const stamp = await getOptional<{ fingerprint: string }>(
    db,
    'SELECT fingerprint FROM local_schema LIMIT 1',
  )
  return stamp?.fingerprint === schemaFingerprint() ? 'current' : 'outdated'
}

/** Records that the tables now match this build's `schema.sql`. */
export async function stampSchema(db: SyncSql): Promise<void> {
  await db.execute('CREATE TABLE IF NOT EXISTS local_schema (fingerprint TEXT NOT NULL)')
  await db.execute('DELETE FROM local_schema')
  await db.execute('INSERT INTO local_schema (fingerprint) VALUES (?)', [schemaFingerprint()])
}

/**
 * Builds the tables afresh from this build's `schema.sql` and forgets the sync
 * state, so everything downloads again. A change still waiting to upload
 * cannot go up in the old shape: it is kept in the not-saved list, with the row
 * as it was, rather than lost. Resolves to how many were kept. What the
 * not-saved list already held, and has not been dismissed, stays in it.
 *
 * The snapshots use the old tables' columns. An older build may lack a table
 * this one has; no change can be waiting in a table that does not exist. Run
 * before sync connects and before the upload triggers exist, as
 * `openWebDatabase` does.
 */
export async function rebuildForSchema(db: {
  writeTransaction<T>(fn: (tx: SyncSql) => Promise<T>): Promise<T>
}): Promise<number> {
  return db.writeTransaction(async (tx) => {
    const columns = await readExistingColumns(tx)
    const entries = await pendingEntries(tx)
    const kept = []
    for (const entry of entries) {
      kept.push({
        entry,
        code: NOT_SENT,
        reason: SCHEMA_UPDATE_REASON,
        localRow: await snapshotRow(tx, columns, entry.table, entry.id),
      })
    }
    // The not-saved list outlives the rebuild: what it held, and what the
    // upload just before it refused (`web/schemaUpgrade.ts`), would be lost.
    const hasList = await getOptional(
      tx,
      "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sync_rejections'",
    )
    const listed = hasList
      ? await tx.getAll<Record<string, unknown>>(
          `SELECT ${REJECTION_COLUMNS.join(', ')} FROM sync_rejections
           WHERE dismissed_at IS NULL ORDER BY id`,
        )
      : []
    await rebuildTables(tx)
    for (const row of listed) {
      await tx.execute(
        `INSERT INTO sync_rejections (${REJECTION_COLUMNS.join(', ')})
         VALUES (${REJECTION_COLUMNS.map(() => '?').join(', ')})`,
        REJECTION_COLUMNS.map((c) => row[c] ?? null),
      )
    }
    await recordWithSnapshots(tx, kept)
    await clearServerState(tx)
    await stampSchema(tx)
    return kept.length
  })
}
