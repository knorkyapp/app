import { ref } from 'vue'
import { invoke } from '@tauri-apps/api/core'
import { RELEASES_URL } from '@/config/app'
import { openExternal } from '@/utils/openExternal'
import { createLogger } from '@/utils/log'

const log = createLogger('database')

/** Mirrors `migrations::SchemaAhead` in src-tauri. */
export interface SchemaAhead {
  fileVersion: number
  buildVersion: number
}

/** Mirrors `UpdateView` in src-tauri/src/update.rs, as far as needed here. */
type UpdateView = { state: 'idle' } | { state: string; version?: string }

/**
 * Where the update check on the error screen stands. `none`: nothing newer is
 * published (a test version may have written the file); `off`: a development
 * build, which never updates itself.
 */
export type UpdateStep =
  'idle' | 'checking' | 'downloading' | 'ready' | 'installing' | 'none' | 'off' | 'failed'

/**
 * The ways out of "this database was written by a newer version", for the
 * error screen (`NewerDatabaseActions.vue`). The update store is not used:
 * it belongs to the app shell, which never mounts behind that screen.
 */
export function useNewerDatabase() {
  const update = ref<UpdateStep>('idle')
  const version = ref('')
  const setAsidePath = ref('')
  const failed = ref(false)

  async function checkForUpdate(): Promise<void> {
    if (update.value === 'checking' || update.value === 'downloading') return
    update.value = 'checking'
    try {
      const status = await invoke<{ enabled: boolean }>('update_status')
      if (!status.enabled) {
        update.value = 'off'
        return
      }
      let view = await invoke<UpdateView>('update_check')
      if (view.state === 'idle') {
        update.value = 'none'
        return
      }
      version.value = 'version' in view ? (view.version ?? '') : ''
      if (view.state === 'available') {
        update.value = 'downloading'
        view = await invoke<UpdateView>('update_download')
      }
      update.value = view.state === 'ready' ? 'ready' : 'failed'
    } catch (e) {
      log.warn('update check from the database error screen failed', e)
      update.value = 'failed'
    }
  }

  async function installUpdate(): Promise<void> {
    update.value = 'installing'
    try {
      await invoke('update_install')
    } catch (e) {
      log.error('could not install the update', e)
      update.value = 'failed'
    }
  }

  async function revealFile(): Promise<void> {
    try {
      await invoke('reveal_db_file')
    } catch (e) {
      log.warn('could not show the database file', e)
    }
  }

  async function setAside(): Promise<void> {
    failed.value = false
    try {
      setAsidePath.value = await invoke<string>('set_aside_newer_db')
    } catch (e) {
      log.error('could not set the database aside', e)
      failed.value = true
    }
  }

  function restart(): void {
    void invoke('restart_app')
  }

  function openReleases(): void {
    void openExternal(RELEASES_URL)
  }

  return {
    update,
    version,
    setAsidePath,
    failed,
    checkForUpdate,
    installUpdate,
    revealFile,
    setAside,
    restart,
    openReleases,
  }
}
