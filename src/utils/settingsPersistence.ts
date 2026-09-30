import { isTauri } from '@/storage'

/**
 * Where settings are persisted:
 * - desktop (Tauri): a JSON file in the OS app-config dir, via the store plugin.
 * - web / tests: localStorage.
 */
export interface SettingsPersistence {
  get<T>(key: string): Promise<T | null>
  set(key: string, value: unknown): Promise<void>
}

// lazily-loaded Tauri store (only on desktop)
let storePromise: Promise<{
  get<T>(key: string): Promise<T | undefined>
  set(key: string, value: unknown): Promise<void>
  save(): Promise<void>
}> | null = null

async function tauriStore() {
  if (!storePromise) {
    storePromise = import('@tauri-apps/plugin-store').then(({ load }) => load('settings.json'))
  }
  return storePromise
}

export const settingsPersistence: SettingsPersistence = {
  async get<T>(key: string): Promise<T | null> {
    if (isTauri()) {
      const store = await tauriStore()
      return (await store.get<T>(key)) ?? null
    }
    const raw = localStorage.getItem(key)
    if (raw === null) return null
    try {
      return JSON.parse(raw) as T
    } catch {
      return raw as unknown as T // tolerate legacy raw (non-JSON) values
    }
  },

  async set(key: string, value: unknown): Promise<void> {
    if (isTauri()) {
      const store = await tauriStore()
      await store.set(key, value)
      await store.save()
    } else {
      localStorage.setItem(key, JSON.stringify(value))
    }
  },
}
