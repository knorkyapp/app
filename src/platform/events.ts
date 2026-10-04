import { APP_SLUG } from '@/config/app'

/** Emitted by `src-tauri/src/sync/controller.rs`, which builds the same names. */
export const SYNC_STATUS_EVENT = `${APP_SLUG}://sync-status`
export const SYNC_APPLIED_EVENT = `${APP_SLUG}://sync-applied`
