// Where the chat's keys are kept, as the other integrations keep theirs
// (integrations/issues/vaults.ts): in the browser, sealed in the account on
// our server; on the desktop, the OS keychain under the service's
// `keyAccount`, or the account, as the user picks when saving. A key in the
// account never comes back to any client: the server uses it when a request
// arrives without one (aiFetch.ts).
import { getSecret } from '@/integrations/secrets'
import {
  accountVault,
  eitherVault,
  keychainVault,
  type TokenVault,
} from '@/integrations/tokenVault'
import { accountKeys, tokensOnlyInAccount } from '@/integrations/accountKeys'
import type { TokenCheck } from '@/integrations/issues/types'
import { isTauri } from '@/storage'
import { aiFetch } from './aiFetch'
import { checkAiKey } from './checkKey'
import { AI_PROVIDERS, type AiProviderId } from './providers'

/** The settings field's vault. `verify` checks a key for this device. */
export function aiKeyVault(
  provider: AiProviderId,
  verify: (key: string) => Promise<TokenCheck>,
): TokenVault {
  const account = accountKeys(provider)
  // the stored key, checked by the server with nothing sent along
  const inAccount = accountVault(account, () => checkAiKey(provider, aiFetch(provider, null)))
  if (tokensOnlyInAccount()) return inAccount
  return eitherVault(
    keychainVault(AI_PROVIDERS[provider].keyAccount, verify),
    inAccount,
    account.available,
  )
}

/** The key a chat turn uses: this device's, sent along with each request, or
 *  the account's, which the server adds itself. */
export type AiKey = { kind: 'device'; key: string } | { kind: 'account' }

/** This device's key first, as for the other integrations; null when neither
 *  place holds one. */
export async function findAiKey(provider: AiProviderId): Promise<AiKey | null> {
  if (isTauri()) {
    const key = await getSecret(AI_PROVIDERS[provider].keyAccount)
    if (key) return { kind: 'device', key }
  }
  return (await accountKeys(provider).hasKey()) ? { kind: 'account' } : null
}
