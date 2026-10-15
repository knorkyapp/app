// Short sounds for what the user does. Which sound each moment makes, if any,
// is picked in Settings › Sounds; every moment is silent until then.
import { useSettingsStore } from '@/stores/settings'
import { SOUND_OFF, type SoundEvent, type SoundId } from './catalog'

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

function play(id: SoundId): void {
  const url = soundUrl(id)
  if (typeof Audio === 'undefined' || !url) return
  const warn = (err: unknown) => console.warn(`could not play the ${id} sound`, err)
  try {
    // play() is a promise in browsers; a missing codec or a blocked autoplay rejects it
    void Promise.resolve(new Audio(url).play()).catch(warn)
  } catch (err) {
    warn(err)
  }
}

/** Plays the sound picked for this moment, if any. Never throws: a sound must not stop the action. */
export function playSoundEffect(event: SoundEvent): void {
  const settings = useSettingsStore()
  const choice = event === 'start' ? settings.startSound : settings.doneSound
  if (choice === SOUND_OFF) return
  const now = Date.now()
  const last = lastPlayedAt.get(event)
  if (last !== undefined && now - last < REPEAT_GAP_MS) return
  lastPlayedAt.set(event, now)
  play(choice)
}

/** Plays a sound whatever is picked: the preview in Settings. */
export function previewSound(id: SoundId): void {
  play(id)
}
