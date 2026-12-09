// Short sounds for what the user does. Which sound each moment makes, if any,
// is picked in Settings › Sounds; every moment is silent until then.
import { useSettingsStore } from '@/stores/settings'
import { SOUND_CUSTOM, SOUND_OFF, SOUND_SETTINGS, type SoundEvent, type SoundId } from './catalog'
import { customSounds, type CustomSoundFile } from './customSound'
import { createLogger } from '@/utils/log'

const log = createLogger('sound')

// Eager: the URLs are a few dozen bytes. The files themselves load only when
// played, because vite.config.ts never inlines a .webm into the bundle.
const FILES = import.meta.glob<string>('../assets/sounds/*.webm', {
  eager: true,
  query: '?url',
  import: 'default',
})

export function soundUrl(id: SoundId): string | undefined {
  return FILES[`../assets/sounds/${id}.webm`]
}

/**
 * Resuming a group starts its tasks one after another. They sound once, as
 * one action, not once per task.
 */
export const REPEAT_GAP_MS = 400

const lastPlayedAt = new Map<SoundEvent, number>()

function play(url: string | null | undefined, what: string): void {
  if (typeof Audio === 'undefined' || !url) return
  const warn = (err: unknown) => log.warn(`could not play the ${what} sound`, err)
  try {
    // play() is a promise in browsers; a missing codec or a blocked autoplay rejects it
    void Promise.resolve(new Audio(url).play()).catch(warn)
  } catch (err) {
    warn(err)
  }
}

/**
 * Plays the sound picked for this moment, if any, unless the status bar's
 * mute is on. Never throws: a sound must not stop the action.
 */
export function playSoundEffect(event: SoundEvent): void {
  const settings = useSettingsStore()
  if (settings.soundsMuted) return
  const choice = settings[SOUND_SETTINGS[event]]
  if (choice === SOUND_OFF) return
  const now = Date.now()
  const last = lastPlayedAt.get(event)
  if (last !== undefined && now - last < REPEAT_GAP_MS) return
  lastPlayedAt.set(event, now)
  if (choice === SOUND_CUSTOM) void playCustom(event)
  else play(soundUrl(choice), choice)
}

// The own file each moment played last, so the next one differs.
const lastCustom = new Map<SoundEvent, string>()

/**
 * One file at random; with more than one, never the one played last, so
 * the same sound does not come twice in a row.
 */
export function pickCustomSound(
  files: readonly CustomSoundFile[],
  lastId: string | undefined,
  random: () => number = Math.random,
): CustomSoundFile | undefined {
  const pool = files.length > 1 ? files.filter((f) => f.id !== lastId) : files
  return pool[Math.floor(random() * pool.length)]
}

async function playCustom(event: SoundEvent, id?: string): Promise<void> {
  try {
    const files = await customSounds(event)
    const file = id ? files.find((f) => f.id === id) : pickCustomSound(files, lastCustom.get(event))
    if (!file) return
    lastCustom.set(event, file.id)
    play(file.url, `own ${event}`)
  } catch (err) {
    log.warn(`could not read the own ${event} sound`, err)
  }
}

/** Plays a sound whatever is picked: the preview in Settings. */
export function previewSound(id: SoundId): void {
  play(soundUrl(id), id)
}

/**
 * Plays one of this moment's own files, if it has any: the one with `id`, or
 * one at random as the moment itself would. The preview in Settings.
 */
export function previewCustomSound(event: SoundEvent, id?: string): Promise<void> {
  return playCustom(event, id)
}
