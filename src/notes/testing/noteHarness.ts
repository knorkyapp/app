import { createPinia, setActivePinia } from 'pinia'
import { computed, defineComponent, ref } from 'vue'
import { mount } from '@vue/test-utils'
import { __setRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import type { NoteType } from '@/domain/notes'
import { useNotesStore } from '@/stores/notes'
import { useNoteSession } from '../useNoteSession'

/** A memory repository whose note saves are recorded and can be made to fail. */
export async function noteWorld() {
  setActivePinia(createPinia())
  const repo = createMemoryAdapter()
  __setRepository(repo)
  const workspace = await repo.createWorkspace({ name: 'W', color: '#000000' })
  const saves: { body: string; baseRev: string; rev: string | null }[] = []
  const world = { failing: false }
  const save = repo.saveNoteBody.bind(repo)
  repo.saveNoteBody = async (id, body, baseRev) => {
    const entry = { body, baseRev, rev: null as string | null }
    saves.push(entry)
    if (world.failing) throw new Error('disk full')
    const saved = await save(id, body, baseRev)
    entry.rev = saved.bodyRev
    return saved
  }
  const notes = useNotesStore()
  async function addNote(type: NoteType, body: string) {
    return notes.create({
      workspaceId: workspace.id,
      clientId: null,
      projectId: null,
      type,
      title: 'T',
      body,
      noteDate: '2026-12-17',
    })
  }
  /** Another device's change, as sync brings it in. */
  async function changeElsewhere(id: string, body: string) {
    const saved = await save(id, body, 'elsewhere')
    await notes.load()
    return saved
  }
  return { repo, notes, saves, world, addNote, changeElsewhere }
}

/** Mounts a page that shows the note with this id, as the store has it. */
export function openPage(noteId: string) {
  const shown = ref(noteId)
  let session!: ReturnType<typeof useNoteSession>
  const Page = defineComponent({
    setup() {
      const notes = useNotesStore()
      session = useNoteSession(
        computed(() => notes.items.find((n) => n.id === shown.value) ?? null),
      )
      return () => null
    },
  })
  const wrapper = mount(Page)
  return { session, shown, leave: () => wrapper.unmount() }
}

export function setVisibility(state: 'visible' | 'hidden'): void {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state })
  document.dispatchEvent(new Event('visibilitychange'))
}
