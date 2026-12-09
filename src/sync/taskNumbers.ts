import type { SyncSql } from './sql'

/**
 * Forgets every task's number. Numbers are the server's, per account: once
 * this device leaves the account (sign-out), or is about to upload its rows
 * to one (which numbers them anew), a number kept here could later change,
 * and a task without one shows none. Run it while no sync triggers are
 * installed, so the clear is not queued for upload.
 */
export async function forgetTaskNumbers(db: SyncSql): Promise<void> {
  await db.execute('UPDATE tasks SET number = NULL WHERE number IS NOT NULL')
}
