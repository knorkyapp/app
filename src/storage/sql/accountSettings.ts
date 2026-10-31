// Settings that belong to the account: one row per setting name, its value
// as JSON. Sync can bring two rows for one name (two devices offline); the
// one written last counts.

import type { AccountSettingName, AccountSettings } from '@/domain/types'
import type { SqlTx } from './executor'
import { first, str, type SqlContext } from './common'

// The id breaks a tie, so every device picks the same row.
const NEWEST_FIRST = 'ORDER BY updated_at DESC, id DESC'

async function newestValue(tx: Pick<SqlTx, 'all'>, name: string): Promise<string | null> {
  const row = await first(
    tx,
    `SELECT value FROM account_settings WHERE name = ? AND deleted_at IS NULL ${NEWEST_FIRST} LIMIT 1`,
    [name],
  )
  return row ? str(row, 'value') : null
}

export async function getAccountSetting<K extends AccountSettingName>(
  ctx: SqlContext,
  name: K,
): Promise<AccountSettings[K] | null> {
  const value = await newestValue(ctx.db, name)
  if (value === null) return null
  try {
    return JSON.parse(value) as AccountSettings[K]
  } catch {
    return null
  }
}

/**
 * Writes a setting. A setting that has rows already keeps them (every row,
 * should sync have brought two), so switching it back and forth writes no
 * new rows; a row that already holds the value is left alone.
 */
export async function setAccountSetting<K extends AccountSettingName>(
  ctx: SqlContext,
  name: K,
  value: AccountSettings[K],
): Promise<void> {
  const json = JSON.stringify(value)
  await ctx.db.transaction(async (tx) => {
    const now = ctx.clock.nowIso()
    if ((await newestValue(tx, name)) !== null) {
      await tx.run(
        `UPDATE account_settings SET value = ?2, updated_at = ?3
         WHERE name = ?1 AND deleted_at IS NULL AND value <> ?2`,
        [name, json, now],
      )
    } else {
      await tx.run(
        `INSERT INTO account_settings (id, name, value, created_at, updated_at, deleted_at)
         VALUES (?1, ?2, ?3, ?4, ?4, NULL)`,
        [ctx.ids.next(), name, json, now],
      )
    }
  })
}
