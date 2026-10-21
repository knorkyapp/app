import { computed, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useSettingsStore } from '@/stores/settings'
import type { ErrorDetails, SyncDiagnostics } from '@/sync/diagnostics'
import { APP_VERSION } from '@/config/version'

/** One line of the expert view: a label key under `syncPanel.facts`, and its value. */
export interface SyncFact {
  label: string
  value: string
  /** Shown in a fixed-width font: ids, addresses, messages. */
  mono?: boolean
  tone?: 'good' | 'bad'
}

export interface SyncFactSections {
  connection: SyncFact[]
  errors: SyncFact[]
  identity: SyncFact[]
  addresses: SyncFact[]
  markers: SyncFact[]
}

/** The expert view's labelled lines, from the sync details. */
export function useSyncFacts(details: Ref<SyncDiagnostics | null>) {
  const { t } = useI18n()
  const settings = useSettingsStore()

  const yesNo = (v: boolean | null | undefined, goodWhen?: boolean): Omit<SyncFact, 'label'> => ({
    value:
      v === null || v === undefined
        ? t('syncPanel.facts.unknown')
        : t(`syncPanel.facts.${v ? 'yes' : 'no'}`),
    tone:
      goodWhen === undefined || v === null || v === undefined
        ? undefined
        : v === goodWhen
          ? 'good'
          : 'bad',
  })
  const text = (v: string | number | null | undefined) =>
    v === null || v === undefined || v === '' ? t('syncPanel.facts.unknown') : String(v)
  const when = (iso: string | null | undefined) =>
    iso ? new Date(iso).toLocaleString(settings.locale) : t('syncPanel.facts.unknown')

  function error(label: string, e: ErrorDetails | null | undefined): SyncFact[] {
    if (!e) return [{ label, value: t('syncPanel.facts.none'), tone: 'good' }]
    return [
      { label, value: e.message, mono: true, tone: 'bad' },
      {
        label: '',
        value: `${t(`syncPanel.kinds.${e.kind}`)} · ${t('syncPanel.facts.since', { when: when(e.since) })}`,
      },
    ]
  }

  return computed<SyncFactSections | null>(() => {
    const d = details.value
    if (!d) return null
    const s = d.stream
    return {
      connection: [
        { label: 'platform', value: t(`syncPanel.platform.${d.platform}`) },
        { label: 'version', value: APP_VERSION, mono: true },
        { label: 'controller', ...yesNo(d.connected, true) },
        { label: 'stream', ...yesNo(s?.connected ?? (d.connected === false ? false : null), true) },
        { label: 'downloading', ...yesNo(s?.downloading ?? false) },
        { label: 'uploading', ...yesNo(s?.uploading ?? false) },
        { label: 'transition', ...yesNo(d.transition) },
        ...(d.standby === undefined ? [] : [{ label: 'standby', ...yesNo(d.standby, false) }]),
        { label: 'lastSynced', value: when(s?.lastSyncedAt) },
        { label: 'observedAt', value: when(s?.observedAt) },
      ],
      errors: [
        ...error('downloadError', s?.downloadError),
        ...error('uploadError', s?.uploadError),
      ],
      identity: [
        { label: 'subject', value: text(d.subject), mono: true },
        { label: 'enabledFor', value: text(d.enabledFor), mono: true },
        { label: 'deviceId', value: text(d.deviceId), mono: true },
      ],
      addresses: [
        { label: 'apiUrl', value: text(d.apiUrl), mono: true },
        { label: 'endpoint', value: text(d.credentials?.endpoint), mono: true },
        { label: 'credentialsAt', value: when(d.credentials?.fetchedAt) },
        ...(d.logDir === null ? [] : [{ label: 'logDir', value: d.logDir, mono: true }]),
      ],
      markers: [
        { label: 'paused', ...yesNo(d.paused, false) },
        { label: 'pausedFor', value: text(d.pausedForProtocol) },
        { label: 'protocol', value: text(d.protocol) },
        { label: 'needsResync', ...yesNo(d.needsResync, false) },
        { label: 'firstSyncPending', ...yesNo(d.firstSyncPending, false) },
      ],
    }
  })
}
