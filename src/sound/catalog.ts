// The sounds the user can pick for each moment that may make one (see
// soundEffects.ts). Every id is a file src/assets/sounds/<id>.webm; where each
// file comes from is in src/assets/sounds/LICENSE.md.

export const SOUNDS = ['rise', 'chime', 'pop', 'glass', 'bong'] as const
export type SoundId = (typeof SOUNDS)[number]

/** No sound: what every moment starts with. */
export const SOUND_OFF = 'off'
export type SoundChoice = SoundId | typeof SOUND_OFF

export function isSoundChoice(v: unknown): v is SoundChoice {
  return v === SOUND_OFF || (typeof v === 'string' && (SOUNDS as readonly string[]).includes(v))
}

/** The moments that can make a sound. */
export const SOUND_EVENTS = ['start', 'done'] as const
export type SoundEvent = (typeof SOUND_EVENTS)[number]
