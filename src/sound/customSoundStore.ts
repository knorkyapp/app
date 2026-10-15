// The user's own sound files, one per moment, kept in IndexedDB on this
// device only: they are never uploaded, and never part of sync or a backup.
// IndexedDB because it is the one store for files that the web app and the
// desktop's webview both have.
import type { SoundEvent } from './catalog'

export interface CustomSound {
  /** The file's name as the user picked it, shown in Settings. */
  name: string
  /** Its media type, e.g. "audio/mpeg". */
  type: string
  /** The bytes, as an ArrayBuffer: every browser stores and clones one. */
  bytes: ArrayBuffer
}

const DB_NAME = 'custom-sounds'
const STORE = 'sounds'

let dbPromise: Promise<IDBDatabase> | null = null

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1)
      req.onupgradeneeded = () => req.result.createObjectStore(STORE)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    // a failed open is tried again next time rather than remembered
    dbPromise.catch(() => (dbPromise = null))
  }
  return dbPromise
}

async function run<T>(mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const req = op(db.transaction(STORE, mode).objectStore(STORE))
    req.onsuccess = () => resolve(req.result as T)
    req.onerror = () => reject(req.error)
  })
}

function isCustomSound(v: unknown): v is CustomSound {
  const s = v as CustomSound | null
  return (
    !!s &&
    typeof s.name === 'string' &&
    typeof s.type === 'string' &&
    // not instanceof: a buffer cloned out of the database may come from another realm
    Object.prototype.toString.call(s.bytes) === '[object ArrayBuffer]'
  )
}

export async function loadCustomSound(event: SoundEvent): Promise<CustomSound | null> {
  const found = await run<unknown>('readonly', (s) => s.get(event))
  return isCustomSound(found) ? found : null
}

export async function storeCustomSound(event: SoundEvent, sound: CustomSound): Promise<void> {
  await run('readwrite', (s) => s.put(sound, event))
}

export async function deleteCustomSound(event: SoundEvent): Promise<void> {
  await run('readwrite', (s) => s.delete(event))
}

/** Tests only: close the connection, so the database can be deleted and opened afresh. */
export async function __resetCustomSoundDb(): Promise<void> {
  const open = dbPromise
  dbPromise = null
  if (open) (await open.catch(() => null))?.close()
}
