import { ref, watch } from 'vue'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'
import { useViewStore } from '@/stores/view'
import { useWorkspacesStore } from '@/stores/workspaces'
import type { Workspace } from '@/domain/types'
import { createLogger } from '@/utils/log'

const log = createLogger('sync')

/** How often, and how far apart in ms, the launch looks for a workspace. */
const READ_ATTEMPTS = 3
const READ_RETRY_MS = 500

/**
 * A device mid-first-sync — just signed in, or just rebuilt its database —
 * must not get a locally-created "Default" workspace before the account's own
 * workspaces arrive: it would sit beside them instead of being replaced by
 * them. See "The auto-created Default workspace" in docs/sync.md.
 *
 * Decided with `sync.firstSyncPending()`, a pure DB read, never from the
 * event-driven `sync.status`: the backend's `resume()` at launch is spawned,
 * not awaited, so the in-memory status can still say "off" when the app
 * mounts on a signed-in device. An install that never signs in always gets
 * `false`, and so gets its default immediately.
 */
export function useFirstSyncGate() {
  const sync = useSyncStore()
  const ws = useWorkspacesStore()
  const view = useViewStore()
  const settings = useSettingsStore()

  // Whether there is still a first-sync gate to resolve. Doubles as a mutex:
  // `checkFirstSync` claims it (sets it `false`) synchronously, before its
  // `await`, so a second call while the first is in flight does not start a
  // concurrent query and possibly create a second default workspace. It is
  // set back to `true` only when a check finds the sync still pending.
  const waitingForFirstSync = ref(false)
  // A status event that arrives while a check is in flight must not start a
  // concurrent one (the double-create race above), but its news must not be
  // lost either: the in-flight answer may predate it. The watch sets this
  // instead of checking, and `checkFirstSync` re-checks once it is free.
  let statusChangedWhileChecking = false

  /**
   * Not knowing the workspaces is not having none: a read that fails makes no
   * workspace and is tried again, signed out too, where no sync status would
   * ask for it. Null when it keeps failing: the rest of the launch goes on, and
   * a later status asks once more.
   */
  async function findOrMakeWorkspace(): Promise<Workspace | null> {
    for (let attempt = 1; attempt <= READ_ATTEMPTS; attempt++) {
      try {
        return await ws.ensureDefault()
      } catch (e) {
        log.error('could not look for a workspace', e)
        if (attempt < READ_ATTEMPTS) await new Promise((r) => setTimeout(r, READ_RETRY_MS))
      }
    }
    waitingForFirstSync.value = true
    return null
  }

  async function ensureDefaultWorkspace() {
    const def = await findOrMakeWorkspace()
    await ws.load()
    if (def && !view.selectedWorkspaceId) view.selectWorkspace(def.id)
    // here, not at launch: a device mid-first-sync would hand the account its
    // own old switch before the account's arrives
    try {
      await settings.loadAccountSettings()
    } catch (e) {
      log.error("could not read the account's settings", e)
    }
  }

  /**
   * The one place that asks `sync.firstSyncPending()` and acts on the answer
   * — called both by the launch decision and by the status watch below, so
   * the claim/restore dance around `waitingForFirstSync` only has to be right
   * in one place. Resolves to whether the gate is STILL pending after this
   * call (the launch decides from that, not from the flag, which a concurrent
   * re-check may legitimately clear). A no-op resolving `false` unless
   * something has left the gate armed (`waitingForFirstSync === true`).
   */
  async function checkFirstSync(): Promise<boolean> {
    if (!waitingForFirstSync.value) return false
    waitingForFirstSync.value = false
    statusChangedWhileChecking = false
    let stillPending: boolean
    try {
      stillPending = await sync.firstSyncPending()
    } catch (e) {
      // A failed check must not block the default forever: a local default is
      // recoverable (it merges or is deleted), no default is a broken app. So
      // create it as if there were no gate; nothing is left to re-check.
      log.error('could not check whether the first sync is still pending', e)
      statusChangedWhileChecking = false
      sync.firstSyncWaiting = false
      await ensureDefaultWorkspace()
      return false
    }
    sync.firstSyncWaiting = stillPending
    if (stillPending) {
      waitingForFirstSync.value = true
      if (statusChangedWhileChecking) {
        // The answer may already be stale. Ask again now rather than wait for
        // another event that may never come.
        statusChangedWhileChecking = false
        return await checkFirstSync()
      }
      return true
    }
    await ensureDefaultWorkspace()
    return false
  }

  /**
   * At launch: arms the gate before the first query is sent, so a completion
   * event arriving meanwhile is re-asked, not lost. While the sync is still
   * pending, loads whatever workspaces are already there; the default comes
   * later, from the watch below, once a check finally says it is done.
   */
  async function openAtLaunch(): Promise<void> {
    waitingForFirstSync.value = true
    if (await checkFirstSync()) {
      await ws.load()
      await ws.loadAll()
    }
  }

  // The other half: once the first sync after sign-in (or a rebuild)
  // finishes, make sure a default workspace exists. That is a no-op when the
  // account's own workspaces arrived, and creates one only for an empty
  // account. Triggered by `sync.status` changes, but re-asks the same DB read
  // as the launch decision before acting. While a check is in flight this only
  // records that something happened; two concurrent checks could each see
  // "not pending" and each create a default.
  watch(
    () => sync.status,
    () => {
      if (!waitingForFirstSync.value) {
        statusChangedWhileChecking = true
        return
      }
      void checkFirstSync()
    },
  )

  return { openAtLaunch }
}
