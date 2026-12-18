import { onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { invoke } from '@tauri-apps/api/core'
import { isTauri } from '@/storage'
import { useToastsStore } from '@/stores/toasts'
import { createLogger } from '@/utils/log'
import type { SchemaAhead } from '@/composables/useNewerDatabase'

const log = createLogger('database')

/**
 * How a deferred database move (`set_db_path`, `settings/data.vue`) went at
 * the previous launch, if it did not succeed outright. The backend logs the
 * detail and returns only a path and which localized sentence to show
 * (`settings.dbMoveFailed` / `settings.dbMoveStuck`; see
 * `commands::DbMoveResultView` in `src-tauri` for what `stuck` means).
 */
export interface DbMoveResultView {
  path: string
  stuck: boolean
}

/**
 * Asks the desktop backend, once at mount, whether the database opened.
 *
 * `dbError` is why it could not be opened, or null on a healthy launch. While
 * it is set the app shows it instead of the shell: the shell must never mount
 * on top of the throwaway stand-in database the backend opens instead.
 * `undefined` means the backend has not answered yet, and renders nothing.
 * Starting at `null` would mount the shell on the first tick, and its
 * children's onMounted hooks (workspaces' `ensureDefault` writes a row) would
 * run against the stand-in before the answer arrived.
 */
export function useDatabaseStatus() {
  const toasts = useToastsStore()
  const { t } = useI18n()
  const dbError = ref<string | null | undefined>(undefined)
  // Where the file is, so the error screen can point at something the user
  // can act on. Settings is unreachable from there — that screen replaces the
  // shell.
  const dbPath = ref('')
  // Read regardless of `dbError`: a failed move and a database that refuses
  // to open are independent, and the error screen needs this too.
  const dbMoveResult = ref<DbMoveResultView | null>(null)
  // The file's schema version and this build's, when a newer version wrote
  // the file: refused (`dbError` set) or opened as it is.
  const schemaAhead = ref<SchemaAhead | null>(null)

  onMounted(async () => {
    try {
      dbError.value = await invoke<string | null>('db_error')
    } catch (e) {
      dbError.value = null
      // The web app has no backend and opens no database file: nothing to ask.
      if (!isTauri()) return
      // On the desktop, anything — a dropped handler, a broken IPC — must not
      // be read as "the database is fine" without a trace, or the shell mounts
      // silently over the stand-in.
      if (!/not found/i.test(String(e))) {
        log.error('could not ask the backend whether the database opened', e)
      }
    }
    if (dbError.value) {
      dbPath.value = await invoke<string>('get_db_path').catch(() => '')
    }
    schemaAhead.value = await invoke<SchemaAhead | null>('db_schema_ahead').catch(() => null)
    dbMoveResult.value = await invoke<DbMoveResultView | null>('db_move_result').catch(() => null)
    // A toast only when the shell mounts. With `dbError` set, the error screen
    // shows the same fact itself, since ToastHost never mounts behind it.
    if (!dbError.value && dbMoveResult.value) {
      const key = dbMoveResult.value.stuck ? 'settings.dbMoveStuck' : 'settings.dbMoveFailed'
      toasts.show({ message: t(key, { path: dbMoveResult.value.path }) }, 0)
    }
    // Opened as it is: it works, but what the newer version added is missing
    // here until this one is updated. Shown until dismissed.
    if (!dbError.value && schemaAhead.value) {
      toasts.show({ message: t('dbError.newer.openedAsIs') }, 0)
    }
  })

  return { dbError, dbPath, dbMoveResult, schemaAhead }
}
