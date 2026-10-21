// The sounds the user can pick for each moment that may make one (see
// soundEffects.ts). Every id is a file src/assets/sounds/<id>.webm; where each
// file comes from is in src/assets/sounds/LICENSE.md.

export const SOUNDS = ['rise', 'chime', 'pop', 'glass', 'bong'] as const
export type SoundId = (typeof SOUNDS)[number]

/** No sound: what every moment starts with. */
export const SOUND_OFF = 'off'
/** The user's own files for that moment, one played at random (customSound.ts). */
export const SOUND_CUSTOM = 'custom'
export type SoundChoice = SoundId | typeof SOUND_OFF | typeof SOUND_CUSTOM

export function isSoundChoice(v: unknown): v is SoundChoice {
  return (
    v === SOUND_OFF ||
    v === SOUND_CUSTOM ||
    (typeof v === 'string' && (SOUNDS as readonly string[]).includes(v))
  )
}

/** The moments that can make a sound, in the order Settings lists them. */
export const SOUND_EVENTS = ['add', 'start', 'done'] as const
export type SoundEvent = (typeof SOUND_EVENTS)[number]

/** The settings-store field holding each moment's choice. */
export const SOUND_SETTINGS = {
  add: 'addSound',
  start: 'startSound',
  done: 'doneSound',
} as const satisfies Record<SoundEvent, string>
