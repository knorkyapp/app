import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { effectScope, nextTick, ref, type EffectScope } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { NOTE_TITLE_MAX, type Note, type NotePatch } from '@/domain/notes'
import { useNotesStore } from '@/stores/notes'
import { flushAllNotes } from '@/notes/pendingBodies'
import { useNoteMeta } from './useNoteMeta'

function makeNote(title: string): Note {
  return {
    id: 'n1',
    workspaceId: 'w',
    clientId: null,
    projectId: null,
    type: 'normal',
    title,
    body: '',
    bodyRev: 'r0',
    noteDate: '2026-12-17',
    conflictOf: null,
    pinned: false,
    color: null,
    createdAt: '',
    updatedAt: '',
  }
}

describe('a note’s title', () => {
  let scope: EffectScope
  let update: Mock<(id: string, patch: NotePatch) => Promise<Note>>
  const note = ref(makeNote('Old'))

  function start() {
    return scope.run(() => useNoteMeta(note, { clients: ref([]), projects: ref([]) }))!
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    update = vi.fn(async () => note.value)
    vi.spyOn(useNotesStore(), 'update').mockImplementation(update)
    note.value = makeNote('Old')
    scope = effectScope()
  })
  afterEach(() => scope.stop())

  it('typed but not left, it is saved when the page is hidden', async () => {
    const meta = start()
    meta.focusTitle()
    meta.title.value = 'Typed'
    window.dispatchEvent(new Event('pagehide'))
    await nextTick()
    expect(update).toHaveBeenCalledWith('n1', { title: 'Typed' })
  })

  it('typed but not left, it is saved in the quit hand-over', async () => {
    const meta = start()
    meta.focusTitle()
    meta.title.value = 'Typed'
    await flushAllNotes()
    expect(update).toHaveBeenCalledWith('n1', { title: 'Typed' })
  })

  it('saves nothing on hide when the title was not changed', () => {
    const meta = start()
    meta.focusTitle()
    window.dispatchEvent(new Event('pagehide'))
    expect(update).not.toHaveBeenCalled()
  })

  it('is cut by whole characters: an emoji is not split', async () => {
    const meta = start()
    meta.title.value = 'a'.repeat(NOTE_TITLE_MAX - 1) + '😀😀'
    await meta.saveTitle()
    const saved = update.mock.calls[0][1].title as string
    expect(saved).toBe('a'.repeat(NOTE_TITLE_MAX - 1))
    expect(saved.length).toBeLessThanOrEqual(NOTE_TITLE_MAX)

    meta.title.value = '😀'.repeat(NOTE_TITLE_MAX)
    await meta.saveTitle()
    const emojis = update.mock.calls[1][1].title as string
    expect(emojis).toBe('😀'.repeat(NOTE_TITLE_MAX / 2))
    expect(emojis).not.toMatch(/[\ud800-\udbff]$/)
  })

  it('shows a title changed on another device while the field is not being edited', async () => {
    const meta = start()
    note.value = makeNote('From elsewhere')
    await nextTick()
    expect(meta.title.value).toBe('From elsewhere')
    meta.focusTitle()
    meta.title.value = 'Mine'
    note.value = makeNote('Again elsewhere')
    await nextTick()
    expect(meta.title.value).toBe('Mine')
  })
})
