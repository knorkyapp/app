import { deleteSecret, getSecret, setSecret } from './secrets'
import type { TokenCheck } from './issues/types'

/**
 * Where a provider's token is kept, as the settings field uses it: the OS
 * keychain on the desktop, our server for Linear in the browser. A stored
 * token never comes back out of either: it can be checked or removed.
 */
export interface TokenVault {
  has(): Promise<boolean>
  /** Check a new token with the provider, and store it only if accepted. */
  save(token: string): Promise<TokenCheck>
  /** Check the stored token again; null when none is stored any more. */
  test(): Promise<TokenCheck | null>
  remove(): Promise<void>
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
