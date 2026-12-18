import { triggersInstalled } from './triggers'
import type { SyncSql } from './sql'

/**
 * What a wipe returns when sync's CRUD triggers are installed. The settings
 * page matches on this prefix and explains that signing out comes first.
 */
export const SYNC_ACTIVE_WIPE =
  'SYNC_ACTIVE: sign out before deleting all data — while signed in, this would delete it on every device'

/**
 * Deletes every row of every synced table — and, with `withRejections`, the
 * not-saved list too. A hard delete, run in the caller's write transaction.
 *
 * Refused while the CRUD triggers are installed: a wipe would queue a DELETE
 * for every row, and once uploaded that deletes the same data on every other
 * device of the account.
 *
 * Note texts still waiting to be stored belong to these rows: the caller drops
 * them (`dropPendingBodies`) once its transaction is committed, not before, so
 * a wipe that fails loses none.
 */
export async function wipeData(db: SyncSql, withRejections: boolean): Promise<void> {
  if (await triggersInstalled(db)) throw new Error(SYNC_ACTIVE_WIPE)
  // invoice_exports before clients: it references clients(id) without
  // ON DELETE CASCADE, so deleting the clients first fails the foreign key.
  for (const table of [
    'notes',
    'agent_work',
    'account_settings',
    'dashboard_widgets',
    'breaks',
    'working_days',
    'invoice_exports',
    'time_entries',
    'task_field_values',
    'task_tags',
    'task_links',
    'tasks',
    'projects',
    'client_goals',
    'clients',
    'saved_views',
    'task_fields',
    'tags',
    'workspaces',
  ]) {
    await db.execute(`DELETE FROM ${table}`)
  }
  if (withRejections) await db.execute('DELETE FROM sync_rejections')
}
