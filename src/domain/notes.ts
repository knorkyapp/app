/**
 * Notes. A `normal` note is plain text; an `encrypted` note is stored as an
 * envelope that only its own password opens. The type is fixed when the note
 * is created.
 */
export const NOTE_TYPES = ['normal', 'encrypted'] as const
export type NoteType = (typeof NOTE_TYPES)[number]

export const NOTE_TITLE_MAX = 200
/** UTF-8 bytes; an envelope of this much text stays under the 1 MiB upload chunk. */
export const NOTE_TEXT_MAX_BYTES = 200 * 1024
export const NOTE_PASSWORD_MIN = 8
