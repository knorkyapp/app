// Checking, keeping and playing back the user's own sounds for a moment.
import type { SoundEvent } from './catalog'
import { deleteCustomSound, loadCustomSounds, storeCustomSound } from './customSoundStore'

/** A notification sound needs neither more room nor more time than this. */
export const MAX_CUSTOM_SOUND_BYTES = 1_000_000
export const MAX_CUSTOM_SOUND_SECONDS = 5
/** Enough for variety; every file stays in the browser's storage. */
export const MAX_CUSTOM_SOUNDS = 10
const PROBE_TIMEOUT_MS = 5_000

export type CustomSoundProblem = 'tooBig' | 'tooLong' | 'unreadable' | 'tooMany'

export class CustomSoundError extends Error {
  constructor(readonly problem: CustomSoundProblem) {
    super(`custom sound rejected: ${problem}`)
  }
}

/** One of a moment's own files, ready to play. */
export interface CustomSoundFile {
  id: string
  name: string
  url: string
}

/**
 * How long the browser says the audio at `url` lasts; rejects when it cannot
 * play it at all. Loading it is the only test of "can this browser play this"
 * that holds for every format.
 */
export function probeDuration(url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const audio = new Audio()
    const timer = setTimeout(() => reject(new Error('timed out')), PROBE_TIMEOUT_MS)
    audio.preload = 'metadata'
    audio.onloadedmetadata = () => {
      clearTimeout(timer)
      resolve(audio.duration)
    }
    audio.onerror = () => {
      clearTimeout(timer)
      reject(audio.error ?? new Error('cannot decode'))
    }
    audio.src = url
  })
}

/** Swapped in tests, where jsdom cannot load audio. */
let probe: (url: string) => Promise<number> = probeDuration
export function __setDurationProbe(fn: (url: string) => Promise<number>): void {
  probe = fn
}

// The files of each moment with object URLs, made once per session: playing
// a sound must not wait for the database each time.
const files = new Map<SoundEvent, readonly CustomSoundFile[]>()
// Each moment's read in flight, so two callers share one set of URLs.
const loading = new Map<SoundEvent, Promise<readonly CustomSoundFile[]>>()

function urlFor(bytes: ArrayBuffer, type: string): string {
  return URL.createObjectURL(new Blob([bytes], { type }))
}

// The time part of the last id, so two files added in one millisecond
// still sort in the order they came.
let lastStamp = 0

// Sorts in the order files were added, after the "0" a version-1 file got.
// The random tail keeps two tabs that add at once from sharing an id.
function newId(): string {
  lastStamp = Math.max(Date.now(), lastStamp + 1)
  return lastStamp.toString(36).padStart(9, '0') + Math.random().toString(36).slice(2, 6)
}

/** The files of this moment, oldest first; an empty list when it has none. */
export function customSounds(event: SoundEvent): Promise<readonly CustomSoundFile[]> {
  const known = files.get(event)
  if (known) return Promise.resolve(known)
  let read = loading.get(event)
  if (!read) {
    read = loadCustomSounds(event)
      .then((stored) => {
        const list = stored.map((s) => ({ id: s.id, name: s.name, url: urlFor(s.bytes, s.type) }))
        files.set(event, list)
        return list
      })
      .finally(() => loading.delete(event))
    loading.set(event, read)
  }
  return read
}

/** Refuses audio at `url` that cannot play here or lasts too long. Throws CustomSoundError. */
async function check(url: string): Promise<void> {
  let seconds: number
  try {
    seconds = await probe(url)
  } catch {
    throw new CustomSoundError('unreadable')
  }
  // a stream without an end reports Infinity; NaN means no duration at all
  if (!Number.isFinite(seconds)) throw new CustomSoundError('unreadable')
  if (seconds > MAX_CUSTOM_SOUND_SECONDS) throw new CustomSoundError('tooLong')
}

/** Checks a picked file and adds it to this moment's sounds. Throws CustomSoundError. */
export async function addCustomSound(event: SoundEvent, file: File): Promise<CustomSoundFile> {
  if ((await customSounds(event)).length >= MAX_CUSTOM_SOUNDS) {
    throw new CustomSoundError('tooMany')
  }
  if (file.size > MAX_CUSTOM_SOUND_BYTES) throw new CustomSoundError('tooBig')
  const bytes = await file.arrayBuffer()
  const url = urlFor(bytes, file.type)
  try {
    await check(url)
    const id = newId()
    await storeCustomSound(event, id, { name: file.name, type: file.type, bytes })
    const added = { id, name: file.name, url }
    files.set(event, [...(await customSounds(event)), added])
    return added
  } catch (err) {
    URL.revokeObjectURL(url)
    throw err
  }
}

export async function removeCustomSound(event: SoundEvent, id: string): Promise<void> {
  await deleteCustomSound(event, id)
  // a read in flight started before the delete still lists the file
  await loading.get(event)?.catch(() => null)
  // nothing read yet: the next read finds the file gone
  const list = files.get(event)
  if (!list) return
  const gone = list.find((f) => f.id === id)
  if (gone) URL.revokeObjectURL(gone.url)
  files.set(
    event,
    list.filter((f) => f.id !== id),
  )
}

/** Tests only. */
export function __forgetCustomSoundUrls(): void {
  for (const list of files.values()) for (const f of list) URL.revokeObjectURL(f.url)
  files.clear()
  loading.clear()
}
