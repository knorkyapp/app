import { APP_SLUG } from '@/config/app'
import { createLogger } from '@/utils/log'
import { DATABASE_FILE_LOCK } from './databaseFile'

const log = createLogger('sync')

/**
 * Which tab syncs, in a browser where only one can.
 *
 * On a computer PowerSync syncs from a shared worker every tab talks to. On
 * Android, iOS and Safari it has none: each tab syncs on its own, one at a
 * time, and a second tab waits for the first to let go — which a tab left in
 * the background, or frozen there, may never do. So the tab the user looks at
 * syncs: becoming visible, it tells the others to stand by and takes over.
 *
 * The phone may stop a hidden tab at any moment, and a stopped tab answers no
 * one. So a hidden tab lets go before that can happen: of the database file
 * at once, and of sync after a moment, which leaves time for what was just
 * done to upload. Coming back into view takes both again.
 */

export const HANDOVER_CHANNEL = `${APP_SLUG}-sync-tab`
const CLAIM = 'claim'

/** How long a hidden tab goes on syncing: long enough for a last upload. */
export const STAND_BY_AFTER_HIDDEN_MS = 15_000
/** Asked again: whatever else runs in a hidden tab takes the file back. */
export const RELEASE_FILE_EVERY_MS = 5_000

/** What the hand-over drives: the sync controller. */
export interface TabSync {
  standBy(): Promise<void>
  takeOver(): Promise<void>
}

/** The browser, as far as the hand-over needs it; injectable for tests. */
export interface TabEnvironment {
  document: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>
  channel: Pick<BroadcastChannel, 'postMessage' | 'addEventListener' | 'close'>
  /** The database file's channel: a message asks whoever holds the file to let go. */
  fileChannel: Pick<BroadcastChannel, 'postMessage' | 'close'>
}

/**
 * Whether PowerSync shares one sync between all tabs here. Its own default
 * (`enableMultiTabs` in `resolveAndValidateOptions`), which the app keeps.
 */
export function syncSharedAcrossTabs(): boolean {
  return (
    typeof SharedWorker !== 'undefined' &&
    !/(Android|iPhone|iPod|iPad)/i.test(navigator.userAgent) &&
    !('safari' in window)
  )
}

/**
 * True while this tab should leave the database alone, so that it keeps no
 * hold on the file: hidden, in a browser that may stop it there. A periodic
 * job skips its turn then, and runs when the tab is back.
 */
export function restingInBackground(): boolean {
  return document.visibilityState === 'hidden' && !syncSharedAcrossTabs()
}

/**
 * Starts the hand-over for `sync`, before it resumes: a tab opened in the
 * background stands by at once instead of taking sync from the tab in view.
 * Returns the function that stops it.
 */
export function startTabHandover(
  sync: TabSync,
  env: TabEnvironment = {
    document,
    channel: new BroadcastChannel(HANDOVER_CHANNEL),
    fileChannel: new BroadcastChannel(DATABASE_FILE_LOCK),
  },
): () => void {
  const { document: doc, channel, fileChannel } = env
  const standBy = () => {
    void sync.standBy().catch((err) => log.error('could not stand by', err))
  }

  let standByTimer: ReturnType<typeof setTimeout> | null = null
  let releaseTimer: ReturnType<typeof setInterval> | null = null
  const stopResting = () => {
    if (standByTimer !== null) clearTimeout(standByTimer)
    if (releaseTimer !== null) clearInterval(releaseTimer)
    standByTimer = null
    releaseTimer = null
  }
  const releaseFile = () => fileChannel.postMessage(null)
  const keepReleasingFile = () => {
    releaseFile()
    releaseTimer ??= setInterval(releaseFile, RELEASE_FILE_EVERY_MS)
  }

  const onVisibility = () => {
    if (doc.visibilityState === 'visible') {
      stopResting()
      channel.postMessage(CLAIM)
      void sync.takeOver().catch((err) => log.error('could not take over', err))
    } else {
      keepReleasingFile()
      standByTimer ??= setTimeout(standBy, STAND_BY_AFTER_HIDDEN_MS)
    }
  }
  const onMessage = (event: MessageEvent) => {
    if (event.data === CLAIM) standBy()
  }
  channel.addEventListener('message', onMessage)
  doc.addEventListener('visibilitychange', onVisibility)
  if (doc.visibilityState === 'visible') {
    channel.postMessage(CLAIM)
  } else {
    standBy()
    keepReleasingFile()
  }
  return () => {
    stopResting()
    doc.removeEventListener('visibilitychange', onVisibility)
    channel.close()
    fileChannel.close()
  }
}
