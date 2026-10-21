// The user's own sound files, any number per moment, kept in IndexedDB on this
// device only: they are never uploaded, and never part of sync or a backup.
// IndexedDB because it is the one store for files that the web app and the
// desktop's webview both have.
//
// Each file is one record under the key "<moment>/<id>", so adding or removing
// one never rewrites the others. Version 1 kept one file per moment under the
// key "<moment>"; opening the database moves it to "<moment>/0".
import type { SoundEvent } from './catalog'

export interface CustomSound {
  /** The file's name as the user picked it, shown in Settings. */
  name: string
  /** Its media type, e.g. "audio/mpeg". */
  type: string
  /** The bytes, as an ArrayBuffer: every browser stores and clones one. */
  bytes: ArrayBuffer
}

/** A stored file and the id it is kept under, unique within its moment. */
export interface StoredCustomSound extends CustomSound {
  id: string
}

const DB_NAME = 'custom-sounds'
const DB_VERSION = 2
const STORE = 'sounds'

let dbPromise: Promise<IDBDatabase> | null = null

/** Version 1 → 2: the one file of a moment becomes its first file. */
function moveSingleFiles(store: IDBObjectStore): void {
  const req = store.openCursor()
  req.onsuccess = () => {
    const cursor = req.result
    if (!cursor) return
    const key = String(cursor.key)
    if (!key.includes('/')) {
      store.put(cursor.value, `${key}/0`)
      cursor.delete()
    }
    cursor.continue()
  }
}

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = (e) => {
        if (e.oldVersion < 1) req.result.createObjectStore(STORE)
        else if (e.oldVersion < 2) moveSingleFiles(req.transaction!.objectStore(STORE))
      }
      // A tab still on version 1 never lets go of its connection, so the
      // upgrade would wait for that tab to close; fail now and try again later.
      let blocked = false
      req.onblocked = () => {
        blocked = true
        reject(new Error('another tab holds an older version of the sound database'))
      }
      req.onsuccess = () => {
        const db = req.result
        if (blocked) return db.close()
        // let a newer version in another tab upgrade, and open afresh next time
        db.onversionchange = () => {
          db.close()
          dbPromise = null
        }
        resolve(db)
      }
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

const keyOf = (event: SoundEvent, id: string) => `${event}/${id}`

/** Every file of this moment, oldest first. */
export async function loadCustomSounds(event: SoundEvent): Promise<StoredCustomSound[]> {
  const prefix = keyOf(event, '')
  const range = IDBKeyRange.bound(prefix, `${prefix}￿`)
  const db = await openDb()
  return new Promise((resolve, reject) => {
    const found: StoredCustomSound[] = []
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).openCursor(range)
    req.onsuccess = () => {
      const cursor = req.result
      if (!cursor) return resolve(found)
      const value: unknown = cursor.value
      if (isCustomSound(value))
        found.push({ ...value, id: String(cursor.key).slice(prefix.length) })
      cursor.continue()
    }
    req.onerror = () => reject(req.error)
  })
}

export async function storeCustomSound(
  event: SoundEvent,
  id: string,
  sound: CustomSound,
): Promise<void> {
  await run('readwrite', (s) => s.put(sound, keyOf(event, id)))
}

export async function deleteCustomSound(event: SoundEvent, id: string): Promise<void> {
  await run('readwrite', (s) => s.delete(keyOf(event, id)))
}

/** Tests only: close the connection, so the database can be deleted and opened afresh. */
export async function __resetCustomSoundDb(): Promise<void> {
  const open = dbPromise
  dbPromise = null
  if (open) (await open.catch(() => null))?.close()
}
