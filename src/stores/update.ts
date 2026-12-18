import { defineStore } from 'pinia'
import { ref, watch } from 'vue'
import { isTauri } from '@/storage'
import { APP_SLUG } from '@/config/app'
import { useSettingsStore } from '@/stores/settings'
import { saveNotesInTime } from '@/notes/quitSave'
import { createLogger } from '@/utils/log'

const log = createLogger('update')

/** Mirrors `UpdateView` in src-tauri/src/update.rs. */
export type UpdateView =
  | { state: 'idle' }
  | { state: 'available'; version: string }
  | { state: 'downloading'; version: string }
  | { state: 'ready'; version: string }
  | { state: 'installing' }

/** What the last manual check found, for the settings row. */
export type CheckResult =
  { kind: 'upToDate' } | { kind: 'found' } | { kind: 'failed'; error: string } | { kind: 'off' }

interface UpdateStatus {
  currentVersion: string
  enabled: boolean
  view: UpdateView
}

export const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000
/** A window brought back from the tray or from sleep checks, but not every time it is focused. */
export const FOCUS_CHECK_GAP_MS = 10 * 60 * 1000

/**
 * The desktop app's updates. Rust checks, downloads and installs
 * (src-tauri/src/update.rs); this store asks it to check at launch, every
 * hour and when the window comes back, mirrors what it reports, downloads on
 * the user's click (or at once with `settings.autoDownloadUpdates`), and
 * installs on the user's click. The web app never checks: it gets the new
 * version on reload.
 */
export const useUpdateStore = defineStore('update', () => {
  const settings = useSettingsStore()
  const view = ref<UpdateView>({ state: 'idle' })
  const currentVersion = ref<string | null>(null)
  const enabled = ref(false)
  const checking = ref(false)
  const downloading = ref(false)
  const lastCheck = ref<CheckResult | null>(null)
  let started = false
  let lastCheckedAt = 0
  let interval: ReturnType<typeof setInterval> | null = null
  let unlisten: (() => void) | null = null

  async function call<T>(cmd: string): Promise<T> {
    const { invoke } = await import('@tauri-apps/api/core')
    return invoke<T>(cmd)
  }

  function onFocus(): void {
    if (Date.now() - lastCheckedAt >= FOCUS_CHECK_GAP_MS) void check()
  }

  async function start(): Promise<void> {
    if (started || !isTauri()) return
    started = true
    const { listen } = await import('@tauri-apps/api/event')
    unlisten = await listen<UpdateView>(`${APP_SLUG}://update-state`, (e) => {
      view.value = e.payload
    })
    try {
      const status = await call<UpdateStatus>('update_status')
      currentVersion.value = status.currentVersion
      enabled.value = status.enabled
      view.value = status.view
    } catch (e) {
      log.error('could not read the update status', e)
      return
    }
    if (!enabled.value) return
    await check()
    interval = setInterval(() => void check(), UPDATE_CHECK_INTERVAL_MS)
    window.addEventListener('focus', onFocus)
  }

  /** `manual`: the user asked, so the result is shown, a failure too. */
  async function check(manual = false): Promise<void> {
    if (!isTauri()) return
    if (!enabled.value) {
      if (manual) lastCheck.value = { kind: 'off' }
      return
    }
    if (checking.value) return
    checking.value = true
    lastCheckedAt = Date.now()
    try {
      const found = await call<UpdateView>('update_check')
      view.value = found
      if (manual)
        lastCheck.value = found.state === 'idle' ? { kind: 'upToDate' } : { kind: 'found' }
    } catch (e) {
      log.warn('update check failed', e)
      if (manual) lastCheck.value = { kind: 'failed', error: String(e) }
    } finally {
      checking.value = false
    }
    if (settings.autoDownloadUpdates) await download()
  }

  /** Downloads the announced version; it installs on restart or quit. */
  async function download(): Promise<void> {
    if (view.value.state !== 'available' || downloading.value) return
    downloading.value = true
    try {
      view.value = await call<UpdateView>('update_download')
    } catch (e) {
      // Rust announces the update again, so the user can retry
      log.warn('update download failed', e)
    } finally {
      downloading.value = false
    }
  }

  async function install(): Promise<void> {
    if (view.value.state !== 'ready') return
    view.value = { state: 'installing' }
    try {
      // The installer closes the app. This path does not go through
      // `tray::quit`, which asks the window by itself.
      await saveNotesInTime()
      await call<void>('update_install')
    } catch (e) {
      log.error('could not install the update', e)
      view.value = { state: 'idle' }
    }
  }

  // switched on while a version is announced: fetch it now, not at the next check
  watch(
    () => settings.autoDownloadUpdates,
    (auto) => {
      if (auto) void download()
    },
  )

  /** Tests only: ends the schedule and the listeners. */
  function stop(): void {
    if (interval) clearInterval(interval)
    interval = null
    window.removeEventListener('focus', onFocus)
    unlisten?.()
    unlisten = null
    started = false
  }

  return {
    view,
    currentVersion,
    enabled,
    checking,
    lastCheck,
    start,
    check,
    download,
    install,
    stop,
  }
})
