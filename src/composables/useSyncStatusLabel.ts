import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSyncStore, type SyncStatusView } from '@/stores/sync'

/**
 * How the status reads: `ok` synced, `busy` moving data, `quiet` nothing
 * wrong but not up to date (offline, changes waiting), `alert` something the
 * user has to act on.
 */
export type SyncTone = 'ok' | 'busy' | 'quiet' | 'alert'

export interface SyncStatusLabel {
  text: string
  tone: SyncTone
  /** Signed in, but sync is not turned on for this device. */
  off: boolean
}

/** The i18n key, plural count and tone for one status. */
function classify(status: SyncStatusView): { key: string; count?: number; tone: SyncTone } {
  switch (status.state) {
    case 'off':
      return { key: 'sync.offShort', tone: 'quiet' }
    case 'paused':
      return { key: 'sync.paused', tone: 'alert' }
    case 'signin':
      return { key: 'sync.signin', tone: 'alert' }
    case 'stuck':
      return { key: 'sync.stuck', tone: 'alert' }
    case 'switched':
      return { key: 'sync.switched', tone: 'alert' }
    case 'offline':
      return { key: 'sync.offline', tone: 'quiet' }
    case 'elsewhere':
      return { key: 'sync.elsewhere', tone: 'quiet' }
    case 'connecting':
      return { key: 'sync.syncing', tone: 'busy' }
    case 'online':
      if (status.uploading || status.downloading) return { key: 'sync.syncing', tone: 'busy' }
      if (status.pending > 0) return { key: 'sync.waiting', count: status.pending, tone: 'quiet' }
      return { key: 'sync.synced', tone: 'ok' }
  }
}

/**
 * The one short label the status bar and Settings → Account show for the
 * current sync status, or null before any status has arrived. `off` is a
 * label too: a device signed in before sync existed has it off until the
 * user turns it on, and must be able to see that.
 */
export function useSyncStatusLabel() {
  const sync = useSyncStore()
  const { t } = useI18n()

  return computed<SyncStatusLabel | null>(() => {
    const status = sync.status
    if (!status) return null
    const d = classify(status)
    const text = d.count === undefined ? t(d.key) : t(d.key, d.count)
    return { text, tone: d.tone, off: status.state === 'off' }
  })
}
