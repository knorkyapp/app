import { settingKey } from '@/config/app'
import type { PendingSignIn } from '@/auth/flow'
import type { Session, SessionStore } from '@/auth/session'
import type { SyncMarkers } from '../controller'

/**
 * Where the web app keeps what the desktop keeps in its OS credential store
 * and settings file: the session, the sync markers, and the sign-in on its
 * way to the sign-in page and back.
 *
 * The session — refresh token included — is in `localStorage`. A web app has
 * nowhere safer that survives a reload; what limits the damage is that
 * Logto rotates the refresh token on every use and sign-out revokes it.
 */

const SESSION_KEY = settingKey('web.session')
const PENDING_KEY = settingKey('web.pendingSignIn')
const MARKERS_KEY = settingKey('web.syncMarkers')

function read<T>(storage: Storage, key: string): T | null {
  try {
    const raw = storage.getItem(key)
    return raw === null ? null : (JSON.parse(raw) as T)
  } catch {
    return null
  }
}

function write(storage: Storage, key: string, value: unknown): void {
  if (value === null) storage.removeItem(key)
  else storage.setItem(key, JSON.stringify(value))
}

export const browserSessionStore: SessionStore = {
  async load() {
    return read<Session>(localStorage, SESSION_KEY)
  },
  async save(session) {
    write(localStorage, SESSION_KEY, session)
  },
  async clear() {
    write(localStorage, SESSION_KEY, null)
  },
}

/** Whether a session is stored, without loading anything else. */
export const hasStoredSession = (): boolean => read(localStorage, SESSION_KEY) !== null

/** Kept for the tab only: a sign-in started in one tab ends in the same tab. */
export const pendingSignIn = {
  load: (): PendingSignIn | null => read(sessionStorage, PENDING_KEY),
  save: (pending: PendingSignIn) => write(sessionStorage, PENDING_KEY, pending),
  clear: () => write(sessionStorage, PENDING_KEY, null),
}

interface MarkerValues {
  needsResync: boolean
  pausedFor: number | null
  enabledFor: string | null
}

export function browserSyncMarkers(): SyncMarkers {
  const get = (): MarkerValues =>
    read<MarkerValues>(localStorage, MARKERS_KEY) ?? {
      needsResync: false,
      pausedFor: null,
      enabledFor: null,
    }
  const set = (patch: Partial<MarkerValues>) =>
    write(localStorage, MARKERS_KEY, { ...get(), ...patch })
  return {
    needsResync: () => get().needsResync,
    setNeedsResync: (needsResync) => set({ needsResync }),
    pausedFor: () => get().pausedFor,
    setPausedFor: (pausedFor) => set({ pausedFor }),
    enabledFor: () => get().enabledFor,
    setEnabledFor: (enabledFor) => set({ enabledFor }),
  }
}
