import type { SyncStatusView } from './status'

/**
 * What the sync details say about a status in plain words: what it means,
 * what to do about it, and the one action that helps. i18n keys only — the
 * words are the screen's (`syncPanel.explain.*`, `syncPanel.advice.*`).
 */

/** The one thing the details offer to do about a status. */
export type SyncAction = 'resync' | 'account' | null

export interface SyncExplanation {
  /** `syncPanel.explain.<key>`: what the status means. */
  explain: string
  /** `syncPanel.advice.<key>`: what to do, when there is anything to do. */
  advice: string | null
  action: SyncAction
}

export function explain(status: SyncStatusView): SyncExplanation {
  switch (status.state) {
    case 'off':
      return { explain: 'off', advice: 'off', action: 'account' }
    case 'connecting':
      return { explain: 'connecting', advice: null, action: null }
    case 'offline':
      return { explain: 'offline', advice: 'offline', action: null }
    case 'paused':
      return { explain: 'paused', advice: 'paused', action: null }
    case 'signin':
      return { explain: 'signin', advice: 'signin', action: 'account' }
    case 'stuck':
      return { explain: 'stuck', advice: 'stuck', action: 'resync' }
    case 'switched':
      return { explain: 'switched', advice: 'switched', action: 'account' }
    case 'elsewhere':
      return { explain: 'elsewhere', advice: 'elsewhere', action: null }
    case 'online':
      if (status.uploading || status.downloading) {
        return { explain: 'moving', advice: null, action: null }
      }
      if (status.pending > 0) return { explain: 'waiting', advice: null, action: null }
      return { explain: 'synced', advice: null, action: null }
  }
}
