import { APP_SLUG } from '@/config/app'
import { createLogger } from '@/utils/log'

const log = createLogger('sync')

/**
 * Which tab syncs, in a browser where only one can.
 *
 * On a computer PowerSync syncs from a shared worker every tab talks to. On
 * Android, iOS and Safari it has none: each tab syncs on its own, one at a
 * time, and a second tab waits for the first to let go — which a tab left in
 * the background, or frozen there, may never do. So the tab the user looks at
 * syncs: becoming visible, it tells the others to stand by and takes over.
 * A tab that is hidden stays in charge until another is shown, so a phone
 * with its screen off goes on uploading for as long as the browser lets it.
 */

export const HANDOVER_CHANNEL = `${APP_SLUG}-sync-tab`
const CLAIM = 'claim'

/** What the hand-over drives: the sync controller. */
export interface TabSync {
  standBy(): Promise<void>
  takeOver(): Promise<void>
}

/** The browser, as far as the hand-over needs it; injectable for tests. */
export interface TabEnvironment {
  document: Pick<Document, 'visibilityState' | 'addEventListener' | 'removeEventListener'>
  channel: Pick<BroadcastChannel, 'postMessage' | 'addEventListener' | 'close'>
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
 * Starts the hand-over for `sync`, before it resumes: a tab opened in the
 * background stands by at once instead of taking sync from the tab in view.
 * Returns the function that stops it.
 */
export function startTabHandover(
  sync: TabSync,
  env: TabEnvironment = {
    document,
    channel: new BroadcastChannel(HANDOVER_CHANNEL),
  },
): () => void {
  const { document: doc, channel } = env
  const claim = () => {
    channel.postMessage(CLAIM)
    void sync.takeOver().catch((err) => log.error('could not take over', err))
  }
  const onVisibility = () => {
    if (doc.visibilityState === 'visible') claim()
  }
  const onMessage = (event: MessageEvent) => {
    if (event.data !== CLAIM) return
    void sync.standBy().catch((err) => log.error('could not stand by', err))
  }
  channel.addEventListener('message', onMessage)
  doc.addEventListener('visibilitychange', onVisibility)
  if (doc.visibilityState === 'visible') channel.postMessage(CLAIM)
  else void sync.standBy()
  return () => {
    doc.removeEventListener('visibilitychange', onVisibility)
    channel.close()
  }
}
