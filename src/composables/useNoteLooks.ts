import { useI18n } from 'vue-i18n'
import type { Note, NoteColor } from '@/domain/notes'
import { useNotesStore } from '@/stores/notes'
import { announce } from '@/a11y/announcer'
import { createLogger } from '@/utils/log'

const log = createLogger('notes')

/**
 * Pins a note and gives it a colour. Neither touches its text, so both work
 * on a locked encrypted note too. A pinned card moves to the top, out of
 * sight of a screen reader: the change is announced. A refused write is
 * announced too and logged; the note stays as it was.
 */
export function useNoteLooks() {
  const notes = useNotesStore()
  const { t } = useI18n()

  async function togglePin(note: Note): Promise<void> {
    const pinned = !note.pinned
    try {
      await notes.update(note.id, { pinned })
      announce(t(pinned ? 'notes.pinnedNow' : 'notes.unpinnedNow'))
    } catch (e) {
      log.error('could not pin a note', e)
      announce(t('notes.actionFailed'))
    }
  }

  async function setColor(note: Note, color: NoteColor | null): Promise<void> {
    try {
      await notes.update(note.id, { color })
    } catch (e) {
      log.error('could not colour a note', e)
      announce(t('notes.actionFailed'))
    }
  }

  return { togglePin, setColor }
}
