import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { SYNC_APPLIED_EVENT, SYNC_STATUS_EVENT } from './events'
import type { SyncBackend } from './syncBackend'

/** The desktop's sign-in and sync: the Rust commands. */
export function createDesktopSyncBackend(): SyncBackend {
  return {
    authStatus: () => invoke('auth_status'),
    signIn: (config, screen = 'sign-in') => invoke('auth_sign_in', { config, screen }),
    completedSignIn: async () => null,
    refresh: (config) => invoke('auth_refresh', { config }),
    signOut: (config) => invoke('auth_sign_out', { config }),

    prepare: () => invoke('sync_prepare'),
    enable: (choice) => invoke('sync_enable', { choice }),
    disable: (force) => invoke('sync_disable', { force }),
    reset: (force) => invoke('sync_reset', { force }),
    status: () => invoke('sync_status'),
    firstSyncPending: () => invoke('sync_first_sync_pending'),
    diagnostics: () => invoke('sync_diagnostics'),
    rejections: (includeDismissed) => invoke('sync_rejections', { includeDismissed }),
    dismissRejection: (id) => invoke('sync_dismiss_rejection', { id }),
    restoreRejection: (id) => invoke('sync_restore_rejection', { id }),
    history: (table, rowId) => invoke('sync_history', { table, rowId }),
    deleteAccountData: () => invoke('sync_delete_account_data'),
    deleteAccount: () => invoke('sync_delete_account'),
    mcpResource: () => invoke('sync_mcp_resource'),

    onStatus: (handler) => listen(SYNC_STATUS_EVENT, (event) => handler(event.payload as never)),
    onApplied: (handler) => listen(SYNC_APPLIED_EVENT, () => handler()),
  }
}
