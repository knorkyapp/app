import { Schema, type PendingStatement } from '@powersync/common'
import {
  EXTRA_COLUMN,
  SYNCED_TABLES,
  syncedColumns,
  type SyncedTable,
  type TableColumns,
} from './tables'

/**
 * Applies a server row. `ON CONFLICT DO UPDATE`, never `INSERT OR REPLACE`:
 * REPLACE deletes first, and the delete fires `ON DELETE CASCADE`. A column
 * the row lacks (an older server) falls back to schema.sql's default. Every
 * server column this build does not name lands in `_extra`.
 */
function putStatement(columns: TableColumns, table: SyncedTable): PendingStatement {
  const cols = syncedColumns(columns, table)
  const names = cols.map((c) => c.name).join(', ')
  const values = cols
    .map((c) => (c.default === null ? '?' : `COALESCE(?, ${c.default})`))
    .join(', ')
  const sets = cols.map((c) => `${c.name} = excluded.${c.name}`).join(', ')
  return {
    sql:
      `INSERT INTO ${table} (id, ${names}, ${EXTRA_COLUMN}) VALUES (?, ${values}, ?) ` +
      `ON CONFLICT(id) DO UPDATE SET ${sets}, ${EXTRA_COLUMN} = excluded.${EXTRA_COLUMN}`,
    params: ['Id', ...cols.map((c) => ({ Column: c.name })), 'Rest'],
  }
}

/** A synced table as PowerSync is told about it. */
export interface SyncRawTable {
  schema: { tableName: string; syncedColumns: string[]; ignoreEmptyUpdates: boolean }
  put: PendingStatement
  delete: PendingStatement
}

/** The raw table PowerSync syncs `table` through. */
export function rawTable(columns: TableColumns, table: SyncedTable): SyncRawTable {
  return {
    schema: {
      tableName: table,
      // `_extra` is local-only: never uploaded, never diffed.
      syncedColumns: syncedColumns(columns, table).map((c) => c.name),
      // A second guard: with `syncedColumns` set, the UPDATE trigger already
      // skips writes that change no synced column.
      ignoreEmptyUpdates: true,
    },
    put: putStatement(columns, table),
    delete: { sql: `DELETE FROM ${table} WHERE id = ?`, params: ['Id'] },
    // No `clear`: clearing PowerSync's state must leave the user's rows alone.
  }
}

/** The PowerSync schema: one raw table per synced table, nothing else. */
export function syncSchema(columns: TableColumns): Schema {
  const schema = new Schema({})
  schema.withRawTables(
    Object.fromEntries(SYNCED_TABLES.map((table) => [table, rawTable(columns, table)])),
  )
  return schema
}
