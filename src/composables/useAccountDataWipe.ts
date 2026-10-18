import { getRepository } from '@/storage'
import { getSyncBackend } from '@/platform'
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
