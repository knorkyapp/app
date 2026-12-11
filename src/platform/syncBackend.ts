import type { FirstScreen } from '@/auth/oidc'
import type { SessionView } from '@/auth/session'
import type { ChangeRecord } from '@/sync/api'
import type { FirstRunChoice, Prepared } from '@/sync/controller'
import type { SyncDiagnostics } from '@/sync/diagnostics'
import type { Rejection } from '@/sync/rejections'
import type { SyncStatusView } from '@/sync/status'

/** Where to sign in, as the account settings provide it. */
export interface SignInConfig {
  endpoint: string
  clientId: string
  resource: string
  apiUrl: string
}

/**
 * Everything the account and sync screens ask of the platform: signing in
 * and out, and turning sync on and off. The desktop answers through its Rust
 * commands for now; the browser runs the shared TypeScript sign-in and sync
 * (`src/auth`, `src/sync`). The screens cannot tell the two apart.
 */
export interface SyncBackend {
  authStatus(): Promise<SessionView | null>
  /**
   * Signs in. The desktop resolves once the user is back from the browser;
   * the web app leaves the page for the sign-in server and comes back through
   * `completedSignIn`. `screen` picks the login server's first page: signing
   * in, or creating an account.
   */
  signIn(config: SignInConfig, screen?: FirstScreen): Promise<SessionView>
  /** The sign-in the web app just came back from, once; `null` otherwise. */
  completedSignIn(): Promise<SessionView | null>
  refresh(config: SignInConfig): Promise<SessionView | null>
  signOut(config: SignInConfig): Promise<void>

  prepare(): Promise<Prepared>
  enable(choice: FirstRunChoice): Promise<void>
  /** Sign-out's sync half; `PENDING:<n>` unless `force`. */
  disable(force: boolean): Promise<void>
  /** Resync from the server; `PENDING:<n>` unless `force`. */
  reset(force: boolean): Promise<void>
  status(): Promise<SyncStatusView>
  firstSyncPending(): Promise<boolean>
  /**
   * Everything known about sync here, for the sync details' expert mode;
   * `null` while the web app runs no sync at all (nobody signed in).
   */
  diagnostics(): Promise<SyncDiagnostics | null>
  rejections(includeDismissed: boolean): Promise<Rejection[]>
  dismissRejection(id: number): Promise<void>
  /**
   * Puts a kept change's row back on this device from its snapshot, queued
   * for upload, and dismisses every kept change of that row. Refuses with
   * `NOTHING_TO_RESTORE` or `PARENT_MISSING:<table>` (`src/sync/rejections.ts`).
   */
  restoreRejection(id: number): Promise<void>
  history(table: string, rowId: string): Promise<ChangeRecord[]>
  /**
   * Deletes all of the account's data on the server — from every device.
   * Resolves to the number of rows deleted. This device's own copy is left to
   * the caller (a rebuild), as is refusing while changes wait to upload.
   */
  deleteAccountData(): Promise<number>
  /**
   * Deletes the whole account on the server: its data, its keys and its
   * sign-in. Resolves to the number of synced rows deleted. Signing out and
   * clearing this device are left to the caller.
   */
  deleteAccount(): Promise<number>
  /**
   * The data server's MCP address, from its public metadata document; `null`
   * when nobody is signed in or the server runs without MCP.
   */
  mcpResource(): Promise<string | null>

  /** Subscribes to status changes; resolves to the unsubscribe. */
  onStatus(handler: (view: SyncStatusView) => void): Promise<() => void>
  /** Subscribes to "another device's changes have landed". */
  onApplied(handler: () => void): Promise<() => void>
}
