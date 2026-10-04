import { schemaStatements } from './schemaSql'
import { SYNCED_TABLES } from './tables'
import type { SyncSql } from './sql'

/**
 * Drops every app table and creates them again from `schema.sql`: the
 * "rebuild the database" repair, for a database PowerSync owns outright (the
 * browser's). Destroys all data, the not-saved list included. Dropping a
 * table drops its CRUD triggers too; the controller puts them back when
 * sync is on.
 *
 * Children first, so no table is dropped while another still points at it.
 */
export async function rebuildTables(db: SyncSql): Promise<void> {
  for (const table of [...SYNCED_TABLES].reverse()) {
    await db.execute(`DROP TABLE IF EXISTS ${table}`)
  }
  await db.execute('DROP TABLE IF EXISTS sync_rejections')
  for (const statement of schemaStatements()) await db.execute(statement)
}
