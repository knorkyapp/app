import { defineStore } from 'pinia'
import { ref } from 'vue'
import { getRepository } from '@/storage'
import type { NewNote, Note, NotePatch } from '@/domain/notes'
import { createLogger } from '@/utils/log'
import { useProjectsStore } from './projects'

const log = createLogger('notes')

/**
 * Every note, from the synced `notes` table. Each write re-reads the list, as
 * sync does after another device's change; a refused write is rethrown for the
 * screen to show. Note texts live here only as stored: an encrypted note's is
 * the envelope, never its words.
 */
export const useNotesStore = defineStore('notes', () => {
  const items = ref<Note[]>([])
  const loaded = ref(false)
  const failed = ref(false)

  // Loads can finish out of order: only the one started last is kept.
  let latestLoad = 0

  async function load(): Promise<void> {
    const mine = ++latestLoad
    try {
      const list = await (await getRepository()).listNotes()
      if (mine !== latestLoad) return
      items.value = list
      failed.value = false
    } catch (e) {
      if (mine !== latestLoad) return
      log.error('could not read the notes', e)
      failed.value = true
    } finally {
      if (mine === latestLoad) loaded.value = true
    }
  }

  /**
   * Re-reads the notes if a screen has asked for them before; else there is
   * nothing to refresh, and every note's whole text is a lot to read for that.
   */
  async function reload(): Promise<void> {
    if (latestLoad > 0) await load()
  }

  async function create(input: NewNote): Promise<Note> {
    const created = await (await getRepository()).createNote(input)
    await load()
    return created
  }

  async function update(id: string, patch: NotePatch): Promise<Note> {
    const updated = await (await getRepository()).updateNote(id, patch)
    await load()
    return updated
  }

  /** `baseRev` is the revision the editor loaded, not the one in `items` now. */
  async function saveBody(id: string, body: string, baseRev: string): Promise<Note> {
    const saved = await (await getRepository()).saveNoteBody(id, body, baseRev)
    await load()
    return saved
  }

  async function remove(id: string): Promise<void> {
    await (await getRepository()).deleteNote(id)
    await load()
  }

  /**
   * A client's own notes and those of its projects. Read the projects first
   * (`useProjectsStore().loadAll()`): until they are there a project's note is
   * missing, and the list completes by itself when they arrive.
   */
  function forClient(clientId: string): Note[] {
    const { lookup } = useProjectsStore()
    return items.value.filter(
      (n) =>
        n.clientId === clientId ||
        (n.projectId !== null && lookup.get(n.projectId)?.clientId === clientId),
    )
  }

  function forProject(projectId: string): Note[] {
    return items.value.filter((n) => n.projectId === projectId)
  }

  return {
    items,
    loaded,
    failed,
    load,
    reload,
    create,
    update,
    saveBody,
    remove,
    forClient,
    forProject,
  }
})
