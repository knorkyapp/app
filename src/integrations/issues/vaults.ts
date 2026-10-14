import {
  accountVault,
  eitherVault,
  keychainVault,
  type TokenVault,
} from '@/integrations/tokenVault'
import { tokensOnlyInAccount } from '@/integrations/accountKeys'
import { accountLinearAccess } from './accountLinearAccess'
import { accountGithubAccess, GITHUB_ACCOUNT } from './githubAccess'
import { LINEAR_ACCOUNT } from './linearAccess'
import { readViewer, VIEWER_QUERY, verifyToken as verifyLinear } from './linearProvider'
import { readUser, verifyToken as verifyGithub } from './githubProvider'

/**
 * Where the settings page keeps each issue tracker's token: in the browser,
 * the account on our server; on the desktop, the OS keychain, or — while
 * signed in to a server that can seal tokens — the account, as the user
 * picks when saving.
 */
export function linearVault(): TokenVault {
  const account = accountLinearAccess()
  const inAccount = accountVault(account, async () => readViewer(await account.send(VIEWER_QUERY)))
  if (tokensOnlyInAccount()) return inAccount
  return eitherVault(keychainVault(LINEAR_ACCOUNT, verifyLinear), inAccount, account.available)
}

export function githubVault(): TokenVault {
  const account = accountGithubAccess()
  const inAccount = accountVault(account, async () => readUser(await account.get('/user')))
  if (tokensOnlyInAccount()) return inAccount
  return eitherVault(keychainVault(GITHUB_ACCOUNT, verifyGithub), inAccount, account.available)
}
