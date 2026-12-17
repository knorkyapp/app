import type { Note } from '@/domain/notes'
import { notePlainText } from './preview'

/**
 * Whether a note answers a search. A normal note is searched by its title and
 * its text as it reads, not its markup (a link's address, a `**`); every other note by its title alone: an encrypted note's body is
 * an envelope, and a note of a type this app does not know has no text it can
 * read. An empty search matches everything.
 */
export function noteMatches(note: Note, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase()
  if (needle === '') return true
  if (note.title.toLocaleLowerCase().includes(needle)) return true
  return note.type === 'normal' && notePlainText(note.body).toLocaleLowerCase().includes(needle)
}
