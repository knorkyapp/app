import { PowerSyncDatabase, Schema, WASQLiteVFS } from '@powersync/web'
import { DATABASE_FILE } from './databaseFile'
import { syncSchema } from '../schema'
import { schemaStatements } from '../schemaSql'
import { counts } from '../queue'
import { checkSchema, rebuildForSchema, stampSchema } from '../schemaStamp'
import { readColumns, readExistingColumns, type TableColumns } from '../tables'
import { installTriggers } from '../triggers'
import { createLogger } from '@/utils/log'

const log = createLogger('sync')

export interface WebDatabase {
  db: PowerSyncDatabase
  columns: TableColumns
}

export interface OpenOptions {
  /**
   * Called before anything of a database with another schema is touched;
   * the rebuild starts once it resolves. Without it, at once.
   */
  confirmRebuild?: () => Promise<void>
  /**
   * Called before the tables are rebuilt for a new schema while changes
   * still wait to upload: uploads them, or settles with the user what
   * becomes of them. Whatever still waits when it resolves is kept in the
   * not-saved list. `columns` are the old tables', as the queue was written.
   */
  beforeRebuild?: (db: PowerSyncDatabase, columns: TableColumns, pending: number) => Promise<void>
}

/** One tab at a time; the others wait. Where there are no locks, at once. */
async function onePerBrowser(work: () => Promise<void>): Promise<void> {
  if (!navigator.locks) return work()
  await navigator.locks.request('rebuild-database', work)
}

/**
 * Builds the tables afresh, before the triggers exist and before sync
 * connects: nothing may queue or arrive meanwhile. Unless another tab, started
 * at the same time, has done it while this one waited: its tables are in use.
 */
async function rebuild(db: PowerSyncDatabase, options: OpenOptions): Promise<void> {
  if ((await checkSchema(db)) !== 'outdated') return
  const { pending } = await counts(db)
  if (pending > 0 && options.beforeRebuild) {
    await options.beforeRebuild(db, await readExistingColumns(db), pending)
  }
  const kept = await rebuildForSchema(db)
  log.info(`rebuilt the database for a new schema; ${kept} change(s) kept as not saved`)
}

/**
 * The browser's local database: SQLite in the origin's private file system,
 * under PowerSync. Only a signed-in user has one — signed out, the web app
 * runs on the memory adapter — so the CRUD triggers are always installed and
 * every local write queues for upload.
 *
 * The app owns its tables, as on the desktop: `schema.sql` creates them, and
 * PowerSync syncs into them as raw tables. Built from an older `schema.sql`,
 * they are built afresh and everything downloads again (`schemaStamp.ts`) —
 * after what still waits to upload has gone up (`options.beforeRebuild`).
 */
export async function openWebDatabase(options: OpenOptions = {}): Promise<WebDatabase> {
  const db = new PowerSyncDatabase({
    // The real schema needs the tables' columns, which need the tables: start
    // empty, create the tables, then hand PowerSync the raw tables.
    schema: new Schema({}),
    database: {
      dbFilename: DATABASE_FILE,
      // Works in every major browser, Safari included, and across tabs.
      vfs: WASQLiteVFS.OPFSCoopSyncVFS,
    },
  })
  await db.init()
  if ((await checkSchema(db)) === 'outdated') {
    await options.confirmRebuild?.()
    await onePerBrowser(() => rebuild(db, options))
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
