import { isTauri } from '@/storage'
import { settingsPersistence } from '@/utils/settingsPersistence'
import { settingKey } from '@/config/app'
import { createLogger } from '@/utils/log'

const log = createLogger('keymap')

export const KEYMAP_FILE = 'keymap.json'
export const KEYMAP_STORE_KEY = settingKey('keymap')

/**
 * Where the user keymap lives:
 * - desktop: `keymap.json` in the OS app-config dir, beside settings.json.
 * - web / tests: the same JSON text in localStorage.
 */
export interface KeymapPersistence {
  /** raw JSON text, or null when the user has never saved one */
  read(): Promise<string | null>
  write(text: string): Promise<void>
  /** watch for external edits; resolves to an unwatch function */
  watch(cb: (text: string) => void): Promise<() => void>
  /** absolute path on desktop, null elsewhere */
  filePath(): Promise<string | null>
}

const noop = () => {}

async function fs() {
  return import('@tauri-apps/plugin-fs')
}

export const keymapPersistence: KeymapPersistence = {
  async read() {
    if (!isTauri()) return settingsPersistence.get<string>(KEYMAP_STORE_KEY)
    const { exists, readTextFile, BaseDirectory } = await fs()
    if (!(await exists(KEYMAP_FILE, { baseDir: BaseDirectory.AppConfig }))) return null
    return readTextFile(KEYMAP_FILE, { baseDir: BaseDirectory.AppConfig })
  },

  async write(text) {
    if (!isTauri()) {
      await settingsPersistence.set(KEYMAP_STORE_KEY, text)
      return
    }
    const { writeTextFile, BaseDirectory } = await fs()
    await writeTextFile(KEYMAP_FILE, text, { baseDir: BaseDirectory.AppConfig })
  },

  async watch(cb) {
    if (!isTauri()) return noop
    const { watch, writeTextFile, readTextFile, exists, BaseDirectory } = await fs()
    // ensure the file exists before watching, so a first-run user who edits
    // keymap.json after it's created by the Rust "open" command still gets
    // hot-reload — a watcher that never arms would otherwise require a restart.
    try {
      if (!(await exists(KEYMAP_FILE, { baseDir: BaseDirectory.AppConfig }))) {
        await writeTextFile(KEYMAP_FILE, '[]\n', { baseDir: BaseDirectory.AppConfig })
      }
    } catch (err) {
      // e.g. a brand new profile whose app-config dir doesn't exist yet (it's
      // otherwise created lazily by the settings store's first write): degrade
      // to "no hot-reload this session" rather than throwing out of `watch()`
      // and taking the rest of app startup down with it.
      log.error('could not ensure keymap.json exists for watching', err)
      return noop
    }
    return watch(
      KEYMAP_FILE,
      () => {
        void readTextFile(KEYMAP_FILE, { baseDir: BaseDirectory.AppConfig })
          .then(cb)
          .catch((err) => log.error('could not read keymap.json after a change', err))
      },
      { baseDir: BaseDirectory.AppConfig, delayMs: 200 },
    )
  },

  async filePath() {
    if (!isTauri()) return null
    const { appConfigDir, join } = await import('@tauri-apps/api/path')
    return join(await appConfigDir(), KEYMAP_FILE)
  },
}
