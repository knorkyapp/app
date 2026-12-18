import type { Repository } from '@/storage/Repository'
import { createNoteKey, encryptNote } from '@/notes/crypto/noteCipher'
import { localDay } from '@/utils/dueDate'
import { DEMO, DEMO_NOTE_PASSWORD } from './demoData'

interface Places {
  workspaceId: string
  /** Ids by name, from the clients and projects `seedDemo` just made. */
  clientId: Map<string, string>
  projectId: Map<string, string>
  today: Date
}

/**
 * Writes the sample notes. The encrypted one is sealed here with the real
 * cipher and `DEMO_NOTE_PASSWORD`, so it is a note like any the app makes and
 * no ready-made envelope is kept in the code.
 */
export async function seedDemoNotes(repo: Repository, places: Places): Promise<void> {
  const { today } = places
  for (const n of DEMO.notes) {
    const body = n.encrypted
      ? await encryptNote(await createNoteKey(DEMO_NOTE_PASSWORD), n.text)
      : n.text
    await repo.createNote({
      workspaceId: places.workspaceId,
      clientId: n.client ? (places.clientId.get(n.client) ?? null) : null,
      projectId: n.project ? (places.projectId.get(n.project) ?? null) : null,
      type: n.encrypted ? 'encrypted' : 'normal',
      title: n.title,
      body,
      noteDate: localDay(
        new Date(today.getFullYear(), today.getMonth(), today.getDate() + n.dayIn),
      ),
    })
  }
}
