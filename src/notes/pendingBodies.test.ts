// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { __setRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import type { Repository } from '@/storage/Repository'
import type { Note } from '@/domain/notes'
import { useNotesStore } from '@/stores/notes'
import {
  NOTE_RETRY_MAX_MS,
  NOTE_RETRY_MS,
  dropPendingBodies,
  hasFailed,
  isSaving,
  keepBody,
  newestPlain,
  settled,
  storedVersion,
} from './pendingBodies'
import { notePlainText, plainTextCacheSize } from './preview'

describe('bodies waiting to be stored', () => {
  let repo: Repository
  let note: Note
  let failing: boolean
  const saves: [string, string][] = []

  beforeEach(async () => {
    vi.useFakeTimers()
    for (const level of ['info', 'warn', 'error'] as const)
      vi.spyOn(console, level).mockImplementation(() => {})
    setActivePinia(createPinia())
    repo = createMemoryAdapter()
    __setRepository(repo)
    const workspace = await repo.createWorkspace({ name: 'W', color: '#000000' })
    note = await useNotesStore().create({
      workspaceId: workspace.id,
      clientId: null,
      projectId: null,
      type: 'normal',
      title: '',
      body: 'stored',
      noteDate: '2026-12-17',
    })
    failing = false
    saves.length = 0
    const save = repo.saveNoteBody.bind(repo)
    repo.saveNoteBody = async (id, body, baseRev) => {
      saves.push([body, baseRev])
      if (failing) throw new Error('disk full')
      return save(id, body, baseRev)
    }
  })

  afterEach(() => {
    dropPendingBodies()
    __setRepository(null)
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  /** A body whose save failed, with saving working again afterwards. */
  async function failedBody(body: string) {
    failing = true
    const version = keepBody(note.id, storedVersion(note), body)
    await settled(note.id)
    failing = false
    saves.length = 0
    return version
  }

  it('tries a failed save again until it is stored', async () => {
    failing = true
    const version = keepBody(note.id, storedVersion(note), 'typed')
    expect(isSaving(note.id)).toBe(true)
    await settled(note.id)
    expect([isSaving(note.id), hasFailed(note.id)]).toEqual([false, true])
    await vi.advanceTimersByTimeAsync(NOTE_RETRY_MS)
    expect(saves).toHaveLength(2)
    failing = false
    await vi.advanceTimersByTimeAsync(2 * NOTE_RETRY_MS)
    expect(useNotesStore().items[0].body).toBe('typed')
    expect(version.rev).toBe(useNotesStore().items[0].bodyRev)
    expect([version.body, version.sealed]).toEqual([null, null])
    expect(hasFailed(note.id)).toBe(false)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('waits longer each time a save is refused, and warns once', async () => {
    failing = true
    keepBody(note.id, storedVersion(note), 'typed')
    await settled(note.id)
    const tries: number[] = []
    for (const wait of [5, 10, 20, 40, 80, 160, 300, 300]) {
      await vi.advanceTimersByTimeAsync(wait * 1000 - 1)
      tries.push(saves.length)
      await vi.advanceTimersByTimeAsync(1)
    }
    expect(tries).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(saves).toHaveLength(9)
    expect(NOTE_RETRY_MAX_MS).toBe(300_000)
    expect(vi.mocked(console.warn)).toHaveBeenCalledOnce()
    failing = false
    await vi.advanceTimersByTimeAsync(NOTE_RETRY_MAX_MS)
    expect(useNotesStore().items[0].body).toBe('typed')
  })

  it('keeps no chain of versions behind a stored one', async () => {
    const first = keepBody(note.id, storedVersion(note), 'one')
    await settled(note.id)
    expect(first.parent).toBeNull()
    failing = true
    const second = keepBody(note.id, first, 'two')
    await settled(note.id)
    expect(second.parent).toBe(first)
    failing = false
    await vi.advanceTimersByTimeAsync(NOTE_RETRY_MS)
    expect(second.rev).not.toBeNull()
    expect(second.parent).toBeNull()
  })

  it('a newer body replaces the waiting one it was built on', async () => {
    const first = await failedBody('one')
    keepBody(note.id, first, 'two')
    await settled(note.id)
    expect(saves).toEqual([['two', note.bodyRev]])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a body that never saw the waiting one does not replace it', async () => {
    await failedBody('one')
    keepBody(note.id, storedVersion(note), 'other')
    await settled(note.id)
    // Each names the revision it was written on, so the server keeps both.
    expect(saves).toEqual([
      ['one', note.bodyRev],
      ['other', note.bodyRev],
    ])
  })

  it('a text that cannot be encrypted does not take the waiting one with it', async () => {
    const first = await failedBody('one')
    keepBody(note.id, first, Promise.reject(new Error('no cipher')))
    await settled(note.id)
    expect(useNotesStore().items[0].body).toBe('one')
    expect(hasFailed(note.id)).toBe(true)
  })

  it('a note deleted elsewhere is not retried for ever', async () => {
    await failedBody('typed')
    await repo.deleteNote(note.id)
    await vi.advanceTimersByTimeAsync(NOTE_RETRY_MS)
    expect(saves).toHaveLength(1)
    expect(hasFailed(note.id)).toBe(false)
    expect(newestPlain(note.id)).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps the body when the notes cannot be read either', async () => {
    const list = repo.listNotes
    useNotesStore().items = []
    repo.listNotes = async () => {
      throw new Error('locked')
    }
    await failedBody('typed')
    expect(newestPlain(note.id)?.body).toBe('typed')
    repo.listNotes = list
    await vi.advanceTimersByTimeAsync(NOTE_RETRY_MS)
    expect(useNotesStore().items[0].body).toBe('typed')
  })

  it('dropped bodies are stored neither by a retry nor by a run in progress', async () => {
    await failedBody('typed')
    dropPendingBodies()
    let finish: (body: string) => void = () => {}
    const sealing = new Promise<string>((resolve) => (finish = resolve))
    keepBody(note.id, storedVersion(note), sealing)
    dropPendingBodies()
    finish('sealed')
    await vi.advanceTimersByTimeAsync(NOTE_RETRY_MS)
    expect(saves).toEqual([])
  })

  it('dropping also forgets the remembered plain texts of the notes', () => {
    notePlainText({ id: note.id, bodyRev: note.bodyRev, body: 'some words' })
    expect(plainTextCacheSize()).toBeGreaterThan(0)
    dropPendingBodies()
    expect(plainTextCacheSize()).toBe(0)
  })
})
