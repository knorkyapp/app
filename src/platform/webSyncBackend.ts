import { beginSignIn, completeSignIn, refreshSession, signOut } from '@/auth/flow'
import { AuthError } from '@/auth/errors'
import { viewOf } from '@/auth/session'
import { LogtoTokens } from '@/auth/tokens'
import { dropPendingBodies } from '@/notes/pendingBodies'
import { offView, type SyncStatusView } from '@/sync/status'
import { wipeData } from '@/sync/wipe'
import {
  APPLIED_EVENT,
  STATUS_EVENT,
  currentSyncSession,
  webRuntime,
  type WebRuntime,
} from '@/sync/web/webRuntime'
import { browserSessionStore, pendingSignIn } from '@/sync/web/webStorage'
import { removeServiceWorker } from './serviceWorker'
import type { SyncBackend } from './syncBackend'

/** Where the sign-in server sends the browser back to. Registered in Logto. */
export const CALLBACK_PATH = '/auth/callback'

const fetchImpl: typeof fetch = (input, init) => globalThis.fetch(input, init)

/** Signed-out token source for flows that run before a runtime exists. */
const signedOutTokens = new LogtoTokens(browserSessionStore)

async function signedIn(): Promise<WebRuntime> {
  const rt = await webRuntime()
  if (!rt) throw new AuthError('not-signed-in')
  return rt
}

async function session() {
  const s = await currentSyncSession()
  if (!s) throw new AuthError('not-signed-in')
  return s
}

/**
 * Completes a sign-in the sign-in server just sent the browser back from:
 * call before the app mounts. Stores the session and leaves the address bar
 * clean. Resolves to whether this page load was such a return.
 */
export async function handleSignInCallback(): Promise<boolean> {
  if (window.location.pathname !== CALLBACK_PATH) return false
  const params = new URLSearchParams(window.location.search)
  const pending = pendingSignIn.load()
  pendingSignIn.clear()
  window.history.replaceState(null, '', '/')
  if (!pending) return true
  try {
    const view = await completeSignIn(fetchImpl, browserSessionStore, signedOutTokens, pending, {
      code: params.get('code'),
      state: params.get('state'),
      error: params.get('error_description') ?? params.get('error'),
    })
    sessionStorage.setItem(COMPLETED_KEY, JSON.stringify(view))
  } catch (err) {
    sessionStorage.setItem(FAILED_KEY, err instanceof Error ? err.message : String(err))
  }
  return true
}

const COMPLETED_KEY = 'sign-in.completed'
const FAILED_KEY = 'sign-in.failed'

/** The browser's sign-in and sync: the shared TypeScript stack. */
export function createWebSyncBackend(): SyncBackend {
  return {
    async authStatus() {
      const s = await browserSessionStore.load()
      return s ? viewOf(s) : null
    },

    async signIn(config, screen = 'sign-in') {
      const redirectUri = `${window.location.origin}${CALLBACK_PATH}`
      const { url, pending } = await beginSignIn(fetchImpl, config, redirectUri, screen)
      pendingSignIn.save(pending)
      window.location.assign(url)
      // The page is leaving; nothing after this runs.
      return new Promise(() => undefined)
    },

    async completedSignIn() {
      const failed = sessionStorage.getItem(FAILED_KEY)
      sessionStorage.removeItem(FAILED_KEY)
      if (failed) throw new Error(failed)
      const done = sessionStorage.getItem(COMPLETED_KEY)
      sessionStorage.removeItem(COMPLETED_KEY)
      return done ? JSON.parse(done) : null
    },

    async refresh(config) {
      const rt = await webRuntime()
      return refreshSession(fetchImpl, browserSessionStore, rt?.tokens ?? signedOutTokens, config)
    },

    async signOut(config) {
      const rt = await webRuntime()
      await signOut(fetchImpl, browserSessionStore, rt?.tokens ?? signedOutTokens, config)
      if (rt) {
        // Signed out, the web app keeps nothing of the account in this
        // browser: anyone using it next must not find it here.
        await rt.db.writeTransaction((tx) => wipeData(tx, true))
        dropPendingBodies()
        await rt.db.disconnectAndClear()
      }
      await removeServiceWorker()
      // Back to the signed-out app, which runs in memory.
      window.location.reload()
    },

    async prepare() {
      const rt = await signedIn()
      return rt.controller.prepare(await session(), rt.tokens)
    },
    async enable(choice) {
      const rt = await signedIn()
      await rt.controller.enable(await session(), rt.tokens, choice)
    },
    async disable(force) {
      const rt = await webRuntime()
      await rt?.controller.disable(force)
    },
    async reset(force) {
      await (await signedIn()).controller.reset(force)
    },
    async status() {
      const rt = await webRuntime()
      return rt ? rt.controller.latestStatus() : offView()
    },
    async firstSyncPending() {
      const rt = await webRuntime()
      return rt ? rt.controller.firstSyncPending() : false
    },
    async diagnostics() {
      const rt = await webRuntime()
      return rt ? rt.controller.diagnostics() : null
    },
    async rejections(includeDismissed) {
      const rt = await webRuntime()
      return rt ? rt.controller.rejections(includeDismissed) : []
    },
    async dismissRejection(id) {
      await (await signedIn()).controller.dismissRejection(id)
    },
    async restoreRejection(id) {
      await (await signedIn()).controller.restoreRejection(id)
    },
    async history(table, rowId) {
      const rt = await signedIn()
      return rt.controller.history(await session(), rt.tokens, table, rowId)
    },
    async deleteAccountData() {
      const rt = await signedIn()
      return rt.controller.deleteAccountData(await session(), rt.tokens)
    },
    async deleteAccount() {
      const rt = await signedIn()
      return rt.controller.deleteAccount(await session(), rt.tokens)
    },
    async mcpResource() {
      const rt = await webRuntime()
      const s = await currentSyncSession()
      return rt && s ? rt.controller.mcpResource(s, rt.tokens) : null
    },

    async onStatus(handler) {
      const rt = await webRuntime()
      if (!rt) return () => undefined
      const listener = (e: Event) => handler((e as CustomEvent<SyncStatusView>).detail)
      rt.events.addEventListener(STATUS_EVENT, listener)
      return () => rt.events.removeEventListener(STATUS_EVENT, listener)
    },
    async onApplied(handler) {
      const rt = await webRuntime()
      if (!rt) return () => undefined
      rt.events.addEventListener(APPLIED_EVENT, handler)
      return () => rt.events.removeEventListener(APPLIED_EVENT, handler)
    },
  }
}
