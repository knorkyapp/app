import { LogtoTokens } from '@/auth/tokens'
import { syncTarget } from '@/auth/session'
import { useDeviceStore } from '@/stores/device'
import { SyncController, type SyncEvents, type SyncSession } from '../controller'
import { rebuildTables } from '../rebuild'
import type { SyncStatusView } from '../status'
import type { WebDatabase } from './webDatabase'
import { startTabHandover, syncSharedAcrossTabs } from './tabHandover'
import { browserSessionStore, browserSyncMarkers, hasStoredSession } from './webStorage'
import { createLogger } from '@/utils/log'

const log = createLogger('sync')

/**
 * The web app's signed-in half, built once per tab: the browser database,
 * the access-token source and the sync controller. Signed out, there is none
 * — the web app then runs on the memory adapter, and a sign-in reloads the
 * page into this.
 */
export interface WebRuntime extends WebDatabase {
  controller: SyncController
  tokens: LogtoTokens
  /** Status and "changes landed" events, for the sync backend to forward. */
  events: EventTarget
}

export const STATUS_EVENT = 'sync-status'
export const APPLIED_EVENT = 'sync-applied'

let runtime: Promise<WebRuntime | null> | null = null

/** The session's subject and API, as the controller needs them. */
export async function currentSyncSession(): Promise<SyncSession | null> {
  const session = await browserSessionStore.load()
  if (!session) return null
  return { subject: session.subject, apiUrl: syncTarget(session).apiUrl }
}

async function build(): Promise<WebRuntime | null> {
  if (!hasStoredSession()) return null
  const device = useDeviceStore()
  await device.load()
  const tokens = new LogtoTokens(browserSessionStore)
  const session = await currentSyncSession()
  // Loaded only once someone is signed in: the signed-out app never needs
  // PowerSync's SDK, its workers or its WASM.
  const { openWebDatabase } = await import('./webDatabase')
  const { uploadBeforeSchemaRebuild } = await import('./schemaUpgrade')
  const { untilCurrentBuild } = await import('./currentBuild')
  const markers = browserSyncMarkers()
  const owner = markers.enabledFor()
  const { db, columns } = await openWebDatabase({
    // The dev server has no build id to confirm.
    confirmRebuild: import.meta.env.PROD ? () => untilCurrentBuild() : undefined,
    // A new schema rebuilds the tables; what still waits to upload goes up
    // first — only when the queue is this account's. Another account's queue
    // (its session refused in the background, never signed out) must not go
    // up with this one's token, as `resume` refuses too: it stays in the
    // not-saved list.
    beforeRebuild:
      owner === null || owner === session?.subject
        ? (old, oldColumns, pending) =>
            uploadBeforeSchemaRebuild(old, oldColumns, pending, {
              apiUrl: session?.apiUrl ?? null,
              tokens,
              deviceId: device.id!,
            })
        : undefined,
  })
  const events = new EventTarget()
  const syncEvents: SyncEvents = {
    status: (view: SyncStatusView) =>
      events.dispatchEvent(new CustomEvent(STATUS_EVENT, { detail: view })),
    applied: () => events.dispatchEvent(new Event(APPLIED_EVENT)),
  }
  const controller = new SyncController({
    db,
    columns,
    markers,
    events: syncEvents,
    deviceId: device.id!,
    rebuildTables,
  })
  // Before resuming, so a tab opened in the background does not take sync
  // from the one in view.
  if (!syncSharedAcrossTabs()) startTabHandover(controller)
  // At launch, as the desktop does: reconnect when sync was on. Not awaited:
  // an offline start must not hold up the app.
  void controller.resume(session, tokens).catch((err) => log.error('could not resume', err))
  return { db, columns, controller, tokens, events }
}

/** The runtime, or `null` while signed out. Built on first use. */
export function webRuntime(): Promise<WebRuntime | null> {
  runtime ??= build()
  return runtime
}
