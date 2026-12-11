import { getRepository } from '@/storage'
import { getSyncBackend } from '@/platform'
import { useAccountStore } from '@/stores/account'
import { useSyncStore } from '@/stores/sync'
import { createLogger } from '@/utils/log'

const log = createLogger('account')

/** Why a delete of the account's data did not start. */
export class WaitingChangesError extends Error {
  constructor(readonly pending: number) {
    super(`PENDING:${pending}`)
  }
}

/**
 * Deletes all of the signed-in account's data — on the server, so from every
 * device — and then this device's own copy.
 *
 * Refused while this device still has changes waiting to upload: sent after
 * the delete, a new row among them would come back. Then the server deletes
 * (one transaction: all or nothing), and this device rebuilds its database,
 * which forgets the sync state and downloads again — now nothing. Other
 * devices lose the rows as the deletes reach them through sync.
 */
export async function deleteAccountData(): Promise<void> {
  const pending = useSyncStore().status?.pending ?? 0
  if (pending > 0) throw new WaitingChangesError(pending)
  await (await getSyncBackend()).deleteAccountData()
  // Forced: a change made in the moment since the check above is for data
  // that no longer exists; it is kept in the not-saved list, never sent.
  // The account's data is gone by now whatever happens here: should the
  // rebuild fail, the deletes still reach this device through sync, so it is
  // logged, not reported as a failed delete.
  try {
    await (await getRepository()).rebuildDatabase(true)
  } catch (err) {
    log.error('rebuilding this device failed; sync clears it instead', err)
  }
}

/**
 * Deletes the whole signed-in account — its data on the server, its keys and
 * its sign-in — then signs this device out and clears its own copy.
 *
 * Refused while this device still has changes waiting to upload, like
 * `deleteAccountData`. Once the server has answered, the account is gone:
 * whatever fails on this device afterwards is logged, not reported, and the
 * reload that follows shows a signed-out app.
 */
export async function deleteAccount(): Promise<void> {
  const pending = useSyncStore().status?.pending ?? 0
  if (pending > 0) throw new WaitingChangesError(pending)
  await (await getSyncBackend()).deleteAccount()
  // Forced: there is no account left to upload anything to.
  await useAccountStore().signOut(true)
  try {
    await (await getRepository()).wipeAllData()
  } catch (err) {
    log.error('clearing this device after deleting the account failed', err)
  }
}
