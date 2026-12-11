import { AuthError } from '@/auth/errors'
import { offView } from '@/sync/status'
import type { SyncBackend } from '../syncBackend'

/**
 * A sync backend with nobody signed in and sync off: what every test gets
 * unless it installs another (`__setSyncBackend`). Reads answer "nothing";
 * anything that needs a session refuses, as the real ones do.
 */
export function signedOutBackend(): SyncBackend {
  const refuse = async (): Promise<never> => {
    throw new AuthError('not-signed-in')
  }
  return {
    authStatus: async () => null,
    signIn: refuse,
    completedSignIn: async () => null,
    refresh: async () => null,
    signOut: async () => undefined,
    prepare: refuse,
    enable: refuse,
    disable: async () => undefined,
    reset: refuse,
    status: async () => offView(),
    firstSyncPending: async () => false,
    diagnostics: async () => null,
    rejections: async () => [],
    dismissRejection: refuse,
    restoreRejection: refuse,
    history: async () => [],
    deleteAccountData: refuse,
    deleteAccount: refuse,
    mcpResource: async () => null,
    onStatus: async () => () => undefined,
    onApplied: async () => () => undefined,
  }
}
