import { onScopeDispose, ref, watch, type Ref } from 'vue'
import type { Note, NotePatch } from '@/domain/notes'
import { NOTE_TITLE_MAX } from '@/domain/notes'
import type { Client, Project } from '@/domain/types'
import { useNotesStore } from '@/stores/notes'
import { registerOpenNote } from '@/notes/pendingBodies'
import { usePageHidden } from '@/notes/useAutoLock'
import { isDueDate } from '@/utils/dueDate'
import { createLogger } from '@/utils/log'

const log = createLogger('notes')

/** At most `NOTE_TITLE_MAX` UTF-16 units (the limit the schema checks), cut between characters. */
function cutTitle(title: string): string {
  let out = ''
  for (const char of title) {
    if (out.length + char.length > NOTE_TITLE_MAX) break
    out += char
  }
  return out
}

/**
 * What can be changed on a note while it is locked: its title, its day and its
 * place. None of it is encrypted. Each change is one update; a refused one is
 * shown and the field goes back to what is stored.
 */
export function useNoteMeta(
  note: Ref<Note>,
  places: { clients: Ref<Client[]>; projects: Ref<Project[]> },
) {
  const notes = useNotesStore()
  const title = ref(note.value.title)
  const failed = ref(false)
  /** Changes when a change was refused: the day and place fields show what is stored again. */
  const refused = ref(0)
  let editingTitle = false

  // Another device's change shows, unless the title is being typed.
  watch(
    () => note.value.title,
    (stored) => {
      if (!editingTitle) title.value = stored
    },
  )

  async function change(patch: NotePatch): Promise<void> {
    failed.value = false
    try {
      await notes.update(note.value.id, patch)
    } catch (e) {
      // the error is for the log; it holds no text
      log.error('could not change a note', e)
      failed.value = true
      refused.value++
      title.value = note.value.title
    }
  }

  function focusTitle(): void {
    editingTitle = true
  }

  async function storeTitle(): Promise<void> {
    const next = cutTitle(title.value.trim())
    title.value = next
    if (next !== note.value.title) await change({ title: next })
  }

  async function saveTitle(): Promise<void> {
    editingTitle = false
    await storeTitle()
  }

  // A title typed but not left would be lost when the page goes away or the
  // app quits: it is stored then, and the field stays being edited.
  function saveTypedTitle(): void {
    if (editingTitle) void storeTitle()
  }
  usePageHidden(saveTypedTitle)
  const unregister = registerOpenNote(saveTypedTitle)
  onScopeDispose(unregister)

  async function saveDate(day: string): Promise<void> {
    if (isDueDate(day) && day !== note.value.noteDate) await change({ noteDate: day })
  }

  /** A client or a project, never both; its workspace comes with it. */
  async function savePlace(place: { clientId: string; projectId: string }): Promise<void> {
    const client = places.clients.value.find((c) => c.id === place.clientId)
    const project = places.projects.value.find((p) => p.id === place.projectId)
    const workspaceId = project?.workspaceId ?? client?.workspaceId ?? note.value.workspaceId
    const clientId = project ? null : (client?.id ?? null)
    const projectId = project?.id ?? null
    if (clientId === note.value.clientId && projectId === note.value.projectId) return
    await change({ clientId, projectId, workspaceId })
  }

  return { title, failed, refused, focusTitle, saveTitle, saveDate, savePlace }
}
