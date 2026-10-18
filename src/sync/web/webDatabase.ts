import { PowerSyncDatabase, Schema, WASQLiteVFS } from '@powersync/web'
import { APP_SLUG } from '@/config/app'
import { syncSchema } from '../schema'
import { schemaStatements } from '../schemaSql'
import { checkSchema, rebuildForSchema, stampSchema } from '../schemaStamp'
import { readColumns, type TableColumns } from '../tables'
import { installTriggers } from '../triggers'
import { createLogger } from '@/utils/log'

const log = createLogger('sync')

export interface WebDatabase {
  db: PowerSyncDatabase
  columns: TableColumns
}

/**
 * The browser's local database: SQLite in the origin's private file system,
 * under PowerSync. Only a signed-in user has one — signed out, the web app
 * runs on the memory adapter — so the CRUD triggers are always installed and
 * every local write queues for upload.
 *
 * The app owns its tables, as on the desktop: `schema.sql` creates them, and
 * PowerSync syncs into them as raw tables. Built from an older `schema.sql`,
 * they are built afresh and everything downloads again (`schemaStamp.ts`).
 */
export async function openWebDatabase(): Promise<WebDatabase> {
  const db = new PowerSyncDatabase({
    // The real schema needs the tables' columns, which need the tables: start
    // empty, create the tables, then hand PowerSync the raw tables.
    schema: new Schema({}),
    database: {
      dbFilename: `${APP_SLUG}.db`,
      // Works in every major browser, Safari included, and across tabs.
      vfs: WASQLiteVFS.OPFSCoopSyncVFS,
    },
  })
  await db.init()
  if ((await checkSchema(db)) === 'outdated') {
    // Before the triggers exist and before sync connects: nothing may queue
    // or arrive while the tables are rebuilt.
    const kept = await rebuildForSchema(db)
    log.info(`rebuilt the database for a new schema; ${kept} change(s) kept as not saved`)
  } else {
    await db.writeTransaction(async (tx) => {
      // Every foreign key in schema.sql is deferred: downloaded rows arrive in
      // an order the app does not control.
      for (const statement of schemaStatements()) await tx.execute(statement)
      await stampSchema(tx)
    })
  }
  await db.execute('PRAGMA foreign_keys = ON')
  const columns = await readColumns(db)
  await db.updateSchema(syncSchema(columns))
  await db.writeTransaction((tx) => installTriggers(tx, columns))
  return { db, columns }
}
