// Checking, keeping and playing back the user's own sound for a moment.
import type { SoundEvent } from './catalog'
import { deleteCustomSound, loadCustomSound, storeCustomSound } from './customSoundStore'

/** A notification sound needs neither more room nor more time than this. */
export const MAX_CUSTOM_SOUND_BYTES = 1_000_000
export const MAX_CUSTOM_SOUND_SECONDS = 5
const PROBE_TIMEOUT_MS = 5_000

export type CustomSoundProblem = 'tooBig' | 'tooLong' | 'unreadable'

export class CustomSoundError extends Error {
  constructor(readonly problem: CustomSoundProblem) {
    super(`custom sound rejected: ${problem}`)
  }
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

// Object URLs of the stored files, made once per session: playing a sound
// must not wait for the database each time.
const urls = new Map<SoundEvent, string | null>()

function urlFor(bytes: ArrayBuffer, type: string): string {
  return URL.createObjectURL(new Blob([bytes], { type }))
}

function forget(event: SoundEvent): void {
  const url = urls.get(event)
  if (url) URL.revokeObjectURL(url)
  urls.delete(event)
}

/** Checks a picked file and keeps it as this moment's sound. Throws CustomSoundError. */
export async function saveCustomSound(event: SoundEvent, file: File): Promise<void> {
  if (file.size > MAX_CUSTOM_SOUND_BYTES) throw new CustomSoundError('tooBig')
  const bytes = await file.arrayBuffer()
  const url = urlFor(bytes, file.type)
  let seconds: number
  try {
    seconds = await probe(url)
  } catch {
    URL.revokeObjectURL(url)
    throw new CustomSoundError('unreadable')
  }
  // a stream without an end reports Infinity; NaN means no duration at all
  if (!Number.isFinite(seconds)) {
    URL.revokeObjectURL(url)
    throw new CustomSoundError('unreadable')
  }
  if (seconds > MAX_CUSTOM_SOUND_SECONDS) {
    URL.revokeObjectURL(url)
    throw new CustomSoundError('tooLong')
  }
  await storeCustomSound(event, { name: file.name, type: file.type, bytes })
  forget(event)
  urls.set(event, url)
}

export async function removeCustomSound(event: SoundEvent): Promise<void> {
  await deleteCustomSound(event)
  forget(event)
  urls.set(event, null)
}

/** The playable URL of this moment's own sound, or null when there is none. */
export async function customSoundUrl(event: SoundEvent): Promise<string | null> {
  if (urls.has(event)) return urls.get(event) ?? null
  const sound = await loadCustomSound(event)
  const url = sound ? urlFor(sound.bytes, sound.type) : null
  urls.set(event, url)
  return url
}

/** The name of this moment's own file, for Settings; null when there is none. */
export async function customSoundName(event: SoundEvent): Promise<string | null> {
  return (await loadCustomSound(event))?.name ?? null
}

/** Tests only. */
export function __forgetCustomSoundUrls(): void {
  for (const event of [...urls.keys()]) forget(event)
}
