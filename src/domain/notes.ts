/**
 * Notes. A `normal` note is plain text; an `encrypted` note is stored as an
 * envelope that only its own password opens. The type is fixed when the note
 * is created.
 */
import { z } from 'zod'
import { parseEnvelope } from '@/notes/crypto/envelope'
import { dayKeySchema } from './schemas'

export const NOTE_TYPES = ['normal', 'encrypted'] as const
export type NoteType = (typeof NOTE_TYPES)[number]

export const NOTE_TITLE_MAX = 200
/** UTF-8 bytes; an envelope of this much text stays under the 1 MiB upload chunk. */
export const NOTE_TEXT_MAX_BYTES = 200 * 1024
export const NOTE_PASSWORD_MIN = 8

/**
 * The colours a note's card can have. Stored by name: each theme draws its
 * own shade of it. The server takes these names only (`COLORS` in
 * `server/src/apply/notes.rs`).
 */
export const NOTE_COLORS = [
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'purple',
  'pink',
  'brown',
  'gray',
] as const
export type NoteColor = (typeof NOTE_COLORS)[number]

/** The colour to draw: none for a name this app does not know (a newer app's). */
export function noteColor(note: Pick<Note, 'color'>): NoteColor | null {
  return (NOTE_COLORS as readonly string[]).includes(note.color ?? '')
    ? (note.color as NoteColor)
    : null
}

/** One stored note. */
export interface Note {
  id: string
  workspaceId: string
  /** At most one of `clientId` and `projectId` is set. */
  clientId: string | null
  projectId: string | null
  /** A `NoteType`, or one a newer app made. */
  type: string
  title: string
  /** Markdown, or for an encrypted note the envelope. */
  body: string
  /** Which version of `body` this is. */
  bodyRev: string
  /** The day the note is about, YYYY-MM-DD. */
  noteDate: string
  /** The note this one is a conflicting copy of. */
  conflictOf: string | null
  /** Pinned notes come first in every list of notes. */
  pinned: boolean
  /** A `NoteColor`, one a newer app made, or none. */
  color: string | null
  createdAt: string
  updatedAt: string
}

export type NewNote = Pick<
  Note,
  'workspaceId' | 'clientId' | 'projectId' | 'title' | 'body' | 'noteDate'
> & { type: NoteType }

/** The fields to change; the body goes through `saveNoteBody`, the type never changes. */
export type NotePatch = Partial<
  Pick<Note, 'title' | 'noteDate' | 'workspaceId' | 'clientId' | 'projectId' | 'pinned'> & {
    color: NoteColor | null
  }
>

const title = z.string().trim().max(NOTE_TITLE_MAX, `title is at most ${NOTE_TITLE_MAX} characters`)
const id = z.string().min(1)

export const newNoteSchema = z.object({
  workspaceId: id,
  clientId: id.nullable(),
  projectId: id.nullable(),
  type: z.enum(NOTE_TYPES),
  title,
  body: z.string(),
  noteDate: dayKeySchema,
})

export const notePatchSchema = z.object({
  title: title.optional(),
  noteDate: dayKeySchema.optional(),
  workspaceId: id.optional(),
  clientId: id.nullable().optional(),
  projectId: id.nullable().optional(),
  pinned: z.boolean().optional(),
  color: z.enum(NOTE_COLORS).nullable().optional(),
})

export const noteRevSchema = z.string().min(1, 'base revision is required')

/** A note hangs on a client or on a project, never on both. */
export function assertNotePlace(place: {
  clientId: string | null
  projectId: string | null
}): void {
  if (place.clientId !== null && place.projectId !== null) {
    throw new Error('a note belongs to a client or to a project, not both')
  }
}

/**
 * Refuses a body the type cannot hold. The messages never quote the body: an
 * encrypted note is refused exactly when its text might be readable.
 */
export function assertNoteBody(type: string, body: string): void {
  if (type === 'encrypted') {
    if (parseEnvelope(body) === null) throw new Error('an encrypted note needs a sealed body')
    return
  }
  if (type !== 'normal') throw new Error('this app cannot change a note of this type')
  if (new TextEncoder().encode(body).length > NOTE_TEXT_MAX_BYTES) {
    throw new Error('the note text is too large')
  }
}
