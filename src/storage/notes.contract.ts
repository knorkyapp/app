import { describe, it, expect } from 'vitest'
import type { Clock, IdGen, Repository } from './Repository'
import type { NewNote } from '@/domain/notes'
import { NOTE_TEXT_MAX_BYTES, NOTE_TITLE_MAX } from '@/domain/notes'

const ENVELOPE = JSON.stringify({
  v: 1,
  kdf: {
    name: 'argon2id',
    memoryKiB: 19456,
    passes: 2,
    lanes: 1,
    salt: 'AAAAAAAAAAAAAAAAAAAAAA==',
  },
  cipher: 'aes-256-gcm',
  nonce: 'AAAAAAAAAAAAAAAA',
  data: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
})

/** Notes storage, run against both adapters: they must not drift apart. */
export function notesContract(
  name: string,
  createRepo: (deps?: { clock?: Clock; ids?: IdGen }) => Repository,
): void {
  function fixtures() {
    let t = Date.parse('2026-12-17T10:00:00.000Z')
    const clock: Clock = { nowIso: () => new Date(t).toISOString() }
    let n = 0
    const ids: IdGen = { next: () => `id-${++n}` }
    return { repo: createRepo({ clock, ids }), advance: (ms: number) => (t += ms) }
  }

  async function setup() {
    const f = fixtures()
    const ws = await f.repo.createWorkspace({ name: 'W', color: '#000000' })
    const client = await f.repo.createClient({ workspaceId: ws.id, name: 'C', color: '#ff0000' })
    const other = await f.repo.createClient({ workspaceId: ws.id, name: 'Other', color: '#ff0000' })
    const project = await f.repo.createProject({
      workspaceId: ws.id,
      clientId: client.id,
      name: 'P',
      color: '#00ff00',
    })
    const otherProject = await f.repo.createProject({
      workspaceId: ws.id,
      clientId: other.id,
      name: 'OP',
      color: '#00ff00',
    })
    const note = (over: Partial<NewNote> = {}): NewNote => ({
      workspaceId: ws.id,
      clientId: null,
      projectId: null,
      type: 'normal',
      title: 'Meeting',
      body: '# Hello',
      noteDate: '2026-12-17',
      ...over,
    })
    return { ...f, ws, client, other, project, otherProject, note }
  }

  describe(`${name} — notes`, () => {
    it('has none to begin with', async () => {
      expect(await fixtures().repo.listNotes()).toEqual([])
    })

    it('hands a new note back whole, with a revision and no copy', async () => {
      const { repo, ws, client, note } = await setup()
      const created = await repo.createNote(note({ clientId: client.id, title: '  Plan  ' }))
      expect(created).toEqual({
        id: expect.any(String),
        workspaceId: ws.id,
        clientId: client.id,
        projectId: null,
        type: 'normal',
        title: 'Plan',
        body: '# Hello',
        bodyRev: expect.any(String),
        noteDate: '2026-12-17',
        conflictOf: null,
        pinned: false,
        color: null,
        createdAt: '2026-12-17T10:00:00.000Z',
        updatedAt: '2026-12-17T10:00:00.000Z',
      })
      expect(created.bodyRev).not.toBe(created.id)
      expect(await repo.listNotes()).toEqual([created])
    })

    it('lists by note date, then by creation, newest first', async () => {
      const { repo, advance, note } = await setup()
      const old = await repo.createNote(note({ title: 'old', noteDate: '2026-12-01' }))
      advance(1000)
      const a = await repo.createNote(note({ title: 'a' }))
      advance(1000)
      const b = await repo.createNote(note({ title: 'b' }))
      advance(1000)
      const later = await repo.createNote(note({ title: 'later', noteDate: '2026-12-20' }))
      expect((await repo.listNotes()).map((x) => x.id)).toEqual([later.id, b.id, a.id, old.id])
    })

    it('lists the pinned notes first, each group newest first', async () => {
      const { repo, advance, note } = await setup()
      const old = await repo.createNote(note({ title: 'old', noteDate: '2026-12-01' }))
      advance(1000)
      const mid = await repo.createNote(note({ title: 'mid', noteDate: '2026-12-10' }))
      advance(1000)
      const late = await repo.createNote(note({ title: 'late', noteDate: '2026-12-20' }))
      await repo.updateNote(old.id, { pinned: true })
      await repo.updateNote(mid.id, { pinned: true })
      expect((await repo.listNotes()).map((x) => x.id)).toEqual([mid.id, old.id, late.id])
    })

    it('pins, colours and clears a note, also an encrypted one', async () => {
      const { repo, advance, note } = await setup()
      const created = await repo.createNote(note({ type: 'encrypted', body: ENVELOPE }))
      advance(1000)
      const marked = await repo.updateNote(created.id, { pinned: true, color: 'yellow' })
      expect(marked).toEqual({
        ...created,
        pinned: true,
        color: 'yellow',
        updatedAt: '2026-12-17T10:00:01.000Z',
      })
      // the same pin and colour again write nothing
      advance(1000)
      expect(await repo.updateNote(created.id, { pinned: true, color: 'yellow' })).toEqual(marked)
      const cleared = await repo.updateNote(created.id, { pinned: false, color: null })
      expect(cleared).toEqual({
        ...marked,
        pinned: false,
        color: null,
        updatedAt: '2026-12-17T10:00:02.000Z',
      })
      expect(cleared.body).toBe(ENVELOPE)
    })

    it('refuses a colour it does not know', async () => {
      const { repo, note } = await setup()
      const created = await repo.createNote(note())
      await expect(
        repo.updateNote(created.id, { color: 'neon' as unknown as 'red' }),
      ).rejects.toThrow()
      expect((await repo.listNotes())[0]?.color).toBeNull()
    })

    it('orders notes of the same day and the same instant by id, newest first', async () => {
      const { repo, note } = await setup()
      const a = await repo.createNote(note({ title: 'a' }))
      const b = await repo.createNote(note({ title: 'b' }))
      const c = await repo.createNote(note({ title: 'c' }))
      expect(new Set([a, b, c].map((n) => n.createdAt)).size).toBe(1)
      const byIdDescending = [a, b, c].map((n) => n.id).sort((x, y) => y.localeCompare(x))
      expect((await repo.listNotes()).map((n) => n.id)).toEqual(byIdDescending)
    })

    it('changes only the fields a patch names', async () => {
      const { repo, advance, note, client } = await setup()
      const created = await repo.createNote(note({ clientId: client.id }))
      advance(1000)
      const renamed = await repo.updateNote(created.id, { title: 'Renamed' })
      expect(renamed).toEqual({
        ...created,
        title: 'Renamed',
        updatedAt: '2026-12-17T10:00:01.000Z',
      })
      advance(1000)
      const dated = await repo.updateNote(created.id, { noteDate: '2026-12-18' })
      expect(dated).toEqual({
        ...renamed,
        noteDate: '2026-12-18',
        updatedAt: '2026-12-17T10:00:02.000Z',
      })
      // the body and its revision are not touched by a patch
      expect(dated.body).toBe(created.body)
      expect(dated.bodyRev).toBe(created.bodyRev)
      expect(await repo.listNotes()).toEqual([dated])
    })

    it('writes nothing for a patch that changes nothing', async () => {
      const { repo, advance, note } = await setup()
      const created = await repo.createNote(note())
      advance(1000)
      expect(await repo.updateNote(created.id, {})).toEqual(created)
      expect(await repo.updateNote(created.id, { title: 'Meeting' })).toEqual(created)
    })

    it('moves a note from a client to a project in one patch, and judges the merged result', async () => {
      const { repo, note, client, project } = await setup()
      const created = await repo.createNote(note({ clientId: client.id }))
      await expect(repo.updateNote(created.id, { projectId: project.id })).rejects.toThrow(
        'not both',
      )
      expect((await repo.listNotes())[0]).toEqual(created)
      const moved = await repo.updateNote(created.id, { clientId: null, projectId: project.id })
      expect(moved).toEqual(expect.objectContaining({ clientId: null, projectId: project.id }))
      const back = await repo.updateNote(created.id, { clientId: client.id, projectId: null })
      expect(back).toEqual(expect.objectContaining({ clientId: client.id, projectId: null }))
      const loose = await repo.updateNote(created.id, { clientId: null })
      expect(loose).toEqual(expect.objectContaining({ clientId: null, projectId: null }))
    })

    it('refuses a note on both a client and a project', async () => {
      const { repo, note, client, project } = await setup()
      await expect(
        repo.createNote(note({ clientId: client.id, projectId: project.id })),
      ).rejects.toThrow('not both')
      expect(await repo.listNotes()).toEqual([])
    })

    it('saves a body with a new revision, and the revision the editor loaded as its base', async () => {
      const { repo, note } = await setup()
      const created = await repo.createNote(note())
      const saved = await repo.saveNoteBody(created.id, 'second', created.bodyRev)
      expect(saved.body).toBe('second')
      expect(saved.bodyRev).not.toBe(created.bodyRev)
      // a download replaced the revision while the note was open: the base is still the loaded one
      const third = await repo.saveNoteBody(created.id, 'third', created.bodyRev)
      expect(third.bodyRev).not.toBe(saved.bodyRev)
      expect((await repo.listNotes())[0]).toEqual(third)
    })

    it('writes nothing for the body it already holds, even if the revision moved on', async () => {
      const { repo, advance, note } = await setup()
      const created = await repo.createNote(note())
      advance(1000)
      expect(await repo.saveNoteBody(created.id, created.body, created.bodyRev)).toEqual(created)
      expect(await repo.saveNoteBody(created.id, created.body, 'an-older-rev')).toEqual(created)
      const saved = await repo.saveNoteBody(created.id, 'second', created.bodyRev)
      advance(1000)
      expect(await repo.saveNoteBody(created.id, 'second', 'stale-rev')).toEqual(saved)
      expect((await repo.listNotes())[0]).toEqual(saved)
    })

    it('counts the text limit in UTF-8 bytes', async () => {
      const { repo, note } = await setup()
      const fits = 'x'.repeat(NOTE_TEXT_MAX_BYTES)
      const created = await repo.createNote(note({ body: fits }))
      // 3 bytes each: under the limit in characters, over it in bytes
      const tooBig = '€'.repeat(Math.floor(NOTE_TEXT_MAX_BYTES / 3) + 1)
      await expect(repo.createNote(note({ body: tooBig }))).rejects.toThrow('too large')
      await expect(repo.saveNoteBody(created.id, tooBig, created.bodyRev)).rejects.toThrow(
        'too large',
      )
      expect((await repo.listNotes()).map((n) => n.body)).toEqual([fits])
    })

    it('refuses a readable body on an encrypted note, and never repeats it', async () => {
      const { repo, note } = await setup()
      const canary = 'READABLE-CANARY-TEXT'
      const refused = await repo.createNote(note({ type: 'encrypted', body: canary })).then(
        () => null,
        (e: Error) => e,
      )
      expect(refused).toBeInstanceOf(Error)
      expect(refused?.message).not.toContain(canary)
      expect(await repo.listNotes()).toEqual([])

      const created = await repo.createNote(note({ type: 'encrypted', body: ENVELOPE }))
      const again = await repo.saveNoteBody(created.id, canary, created.bodyRev).then(
        () => null,
        (e: Error) => e,
      )
      expect(again).toBeInstanceOf(Error)
      expect(again?.message).not.toContain(canary)
      expect((await repo.listNotes())[0].body).toBe(ENVELOPE)
    })

    it('refuses a title that is too long, without quoting it', async () => {
      const { repo, note } = await setup()
      const long = 'T'.repeat(NOTE_TITLE_MAX + 1)
      const created = await repo.createNote(note())
      const refused = await repo.updateNote(created.id, { title: long }).then(
        () => null,
        (e: Error) => e,
      )
      expect(refused).toBeInstanceOf(Error)
      expect(refused?.message).not.toContain(long)
      await expect(repo.createNote(note({ title: long }))).rejects.toThrow()
      await expect(repo.createNote(note({ noteDate: '2026-02-30' }))).rejects.toThrow()
    })

    it('soft-deletes a note: it leaves the list and cannot be changed', async () => {
      const { repo, note } = await setup()
      const kept = await repo.createNote(note({ title: 'Kept' }))
      const gone = await repo.createNote(note({ title: 'Gone' }))
      await repo.deleteNote(gone.id)
      expect(await repo.listNotes()).toEqual([kept])
      await expect(repo.updateNote(gone.id, { title: 'Back' })).rejects.toThrow('not found')
      await expect(repo.saveNoteBody(gone.id, 'x', gone.bodyRev)).rejects.toThrow('not found')
      await expect(repo.deleteNote(gone.id)).rejects.toThrow('not found')
      await expect(repo.updateNote('missing', { title: 'x' })).rejects.toThrow(
        'note missing not found',
      )
    })

    it('deletes a client with its own notes and its projects’, and leaves the others', async () => {
      const { repo, note, client, project, other, otherProject } = await setup()
      await repo.createNote(note({ title: 'client', clientId: client.id }))
      await repo.createNote(note({ title: 'project', projectId: project.id }))
      await repo.createNote(note({ title: 'workspace' }))
      await repo.createNote(note({ title: 'other client', clientId: other.id }))
      await repo.createNote(note({ title: 'other project', projectId: otherProject.id }))
      await repo.deleteClient(client.id)
      expect((await repo.listNotes()).map((n) => n.title).sort()).toEqual([
        'other client',
        'other project',
        'workspace',
      ])
    })

    it('deletes a workspace with every note in it', async () => {
      const { repo, note, client, ws } = await setup()
      const second = await repo.createWorkspace({ name: 'Second', color: '#000000' })
      await repo.createNote(note({ title: 'in', clientId: client.id }))
      await repo.createNote(note({ title: 'in too' }))
      await repo.createNote(note({ title: 'elsewhere', workspaceId: second.id }))
      await repo.deleteWorkspace(ws.id)
      expect((await repo.listNotes()).map((n) => n.title)).toEqual(['elsewhere'])
    })
  })
}
