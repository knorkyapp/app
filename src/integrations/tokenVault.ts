import { deleteSecret, getSecret, setSecret } from './secrets'
import type { TokenCheck } from './issues/types'

/** Where a token is kept: the OS keychain of this device, or the user's
 *  account on our server, which every signed-in device reaches. */
export type KeyPlace = 'device' | 'account'

/**
 * Where a provider's token is kept, as the settings field uses it: the OS
 * keychain on the desktop, the account on our server — in the browser, the
 * only place. A stored token never comes back out of either: it can be
 * checked or removed.
 */
export interface TokenVault {
  has(): Promise<boolean>
  /** Check a new token with the provider, and store it only if accepted;
   *  in `place`, when the vault offers a choice. */
  save(token: string, place?: KeyPlace): Promise<TokenCheck>
  /** Check the stored token again; null when none is stored any more. */
  test(): Promise<TokenCheck | null>
  remove(): Promise<void>
  /** Where the stored token is, when the vault keeps it in one of two
   *  places; null when none is stored. */
  place?(): Promise<KeyPlace | null>
  /** Whether saving should ask where to keep the token: true only while
   *  both places can take it. */
  offersChoice?(): Promise<boolean>
}

/** The OS keychain, under `account`; `verify` asks the provider. */
export function keychainVault(
  account: string,
  verify: (token: string) => Promise<TokenCheck>,
): TokenVault {
  return {
    async has() {
      return (await getSecret(account)) !== null
    },
    async save(token) {
      const check = await verify(token)
      if (check.ok) await setSecret(account, token)
      return check
    },
    async test() {
      const stored = await getSecret(account)
      return stored === null ? null : verify(stored)
    },
    remove: () => deleteSecret(account),
  }
}

/** What the account's side of a provider offers (`accountKeys`). */
export interface AccountKeyStore {
  hasKey(): Promise<boolean>
  available(): Promise<boolean>
  saveKey(token: string): Promise<TokenCheck>
  deleteKey(): Promise<void>
}

/** The account on our server. The service checks a token before the server
 *  stores it; `check` asks the service about the stored one, through the
 *  server, since no client ever holds it again. */
export function accountVault(keys: AccountKeyStore, check: () => Promise<TokenCheck>): TokenVault {
  return {
    has: () => keys.hasKey(),
    save: (token) => keys.saveKey(token),
    async test() {
      if (!(await keys.hasKey())) return null
      try {
        return await check()
      } catch (err) {
        return { ok: false, message: (err as Error).message }
      }
    },
    remove: () => keys.deleteKey(),
  }
}

/**
 * The desktop signed in: a token goes on this device or into the account,
 * as the user picks. One on the device is the one used here, so it is the
 * one tested and removed first.
 */
export function eitherVault(
  device: TokenVault,
  account: TokenVault,
  accountAvailable: () => Promise<boolean>,
): TokenVault {
  async function place(): Promise<KeyPlace | null> {
    if (await device.has()) return 'device'
    return (await account.has()) ? 'account' : null
  }
  async function stored(): Promise<TokenVault | null> {
    const where = await place()
    return where === null ? null : where === 'device' ? device : account
  }
  return {
    place,
    offersChoice: accountAvailable,
    has: async () => (await place()) !== null,
    save: (token, where = 'device') =>
      where === 'account' ? account.save(token) : device.save(token),
    test: async () => (await stored())?.test() ?? null,
    remove: async () => (await stored())?.remove(),
  }
}
