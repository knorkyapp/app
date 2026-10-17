import { defineStore } from 'pinia'
import { ref } from 'vue'
import { settingKey } from '@/config/app'
import { uuid } from '@/utils/uuid'

// Where a browser tab's own generated id is kept. Separate from
// `<slug>.deviceId`, which names the Rust-side `tauri-plugin-store` key for the
// desktop build — the two are never read by the same runtime.
const BROWSER_DEVICE_ID_KEY = settingKey('browserDeviceId')

/**
 * A browser tab has no Rust-stamped device id, but it is still a device in its
 * own right — the web build is a planned target, not a degraded desktop. So it
 * gets an id too: generated once and persisted in localStorage, so this tab
 * keeps the same identity across reloads instead of a fresh one claiming every
 * running entry as its own on every page load.
 */
function loadOrCreateBrowserDeviceId(): string {
  try {
    const existing = localStorage.getItem(BROWSER_DEVICE_ID_KEY)
    if (existing) return existing
    const generated = uuid()
    localStorage.setItem(BROWSER_DEVICE_ID_KEY, generated)
    return generated
  } catch {
    // Storage unavailable (quota / private mode): still hand back an id — it
    // just won't survive a reload. Better than `id` staying null, which would
    // make ownership checks fail-open (every entry looks foreign, nothing
    // ever gets banked).
    return uuid()
  }
}

/**
 * This machine's stable identity, as generated (once) and persisted by the
 * Rust side (`<slug>.deviceId` in `tauri-plugin-store`, beside `<slug>.dbPath`).
 * Not stored in the database: it names this machine, and the database is the
 * thing that syncs between machines.
 */
export const useDeviceStore = defineStore('device', () => {
  const id = ref<string | null>(null)

  // Remembered so several concurrent callers (the timer store's `init`, a
  // rebalance, a device-aware component) share one `invoke` instead of each
  // issuing its own — harmless individually, but noisy, and a second answer
  // resolving after the first must not reset `id`.
  let inFlight: Promise<void> | null = null

  async function load(): Promise<void> {
    if (id.value !== null) return
    inFlight ??= (async () => {
      try {
        const { invoke } = await import('@tauri-apps/api/core')
        // The real command's signature returns a plain String, never null;
        // `?? loadOrCreateBrowserDeviceId()` below still covers a resolved
        // null defensively, so both "no bridge at all" (catch) and "bridge
        // present but answered nothing" land on the same fallback.
        const fromRust = await invoke<string | null>('device_id')
        id.value = fromRust ?? loadOrCreateBrowserDeviceId()
      } catch {
        // No Tauri IPC bridge (the browser dev server, or the web build). A
        // browser tab is a device too — see loadOrCreateBrowserDeviceId — so
        // `id` is never null here, and one ownership rule serves both builds.
        id.value = loadOrCreateBrowserDeviceId()
      } finally {
        inFlight = null
      }
    })()
    return inFlight
  }

  /**
   * This device's id, loaded first. `load()` always produces one; should it
   * ever not, this refuses rather than hand out `''`, which every device
   * without an id would share — and then bank each other's timers.
   */
  async function requireId(): Promise<string> {
    // through the store, so what it does to `load` (a test's, too) applies
    await useDeviceStore().load()
    if (id.value === null) throw new Error('this device has no device id')
    return id.value
  }

  return { id, load, requireId }
})
