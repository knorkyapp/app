// Short sound effects for what the user does, each one off until it is turned
// on in Settings › Sounds. The files are CC0 (Kenney "Interface Sounds"),
// re-encoded as mono Opus in WebM — see src/assets/sounds/LICENSE.md.
import startUrl from '@/assets/sounds/task-start.webm'
import doneUrl from '@/assets/sounds/task-done.webm'
import { useSettingsStore } from '@/stores/settings'

export const SOUND_EFFECTS = ['start', 'done'] as const
export type SoundEffect = (typeof SOUND_EFFECTS)[number]

const SOURCES: Record<SoundEffect, string> = { start: startUrl, done: doneUrl }

/**
 * Resuming a group starts its tasks one after another. They sound once, as
 * one action, not once per task.
 */
export const REPEAT_GAP_MS = 400

const lastPlayedAt = new Map<SoundEffect, number>()

function isEnabled(effect: SoundEffect): boolean {
  const settings = useSettingsStore()
  return effect === 'start' ? settings.soundOnStart : settings.soundOnDone
}

function play(effect: SoundEffect): void {
  if (typeof Audio === 'undefined') return
  const warn = (err: unknown) => console.warn(`could not play the ${effect} sound`, err)
  try {
    // play() is a promise in browsers; a missing codec or a blocked autoplay rejects it
    void Promise.resolve(new Audio(SOURCES[effect]).play()).catch(warn)
  } catch (err) {
    warn(err)
  }
}

/** Plays the effect when the user turned it on. Never throws: a sound must not stop the action. */
export function playSoundEffect(effect: SoundEffect): void {
  if (!isEnabled(effect)) return
  const now = Date.now()
  const last = lastPlayedAt.get(effect)
  if (last !== undefined && now - last < REPEAT_GAP_MS) return
  lastPlayedAt.set(effect, now)
  play(effect)
}

/** Plays the effect whether or not it is turned on: the preview in Settings. */
export function previewSoundEffect(effect: SoundEffect): void {
  play(effect)
}
