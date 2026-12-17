// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { createTestSqlRepository, type TestSqlRepository } from './testing/testRepository'
import { rows } from './testing/fixtures'

function sqlRepo() {
  let t = Date.parse('2026-12-17T10:00:00.000Z')
  let n = 0
  const repo = createTestSqlRepository({
    clock: { nowIso: () => new Date(t).toISOString() },
    ids: { next: () => `n-${++n}` },
  })
  return { repo, advance: (ms: number) => (t += ms) }
}

const stored = (repo: TestSqlRepository, id: string) =>
  rows(repo, 'SELECT * FROM notes WHERE id = ?', id)[0]

/** A repository with a workspace, a client and a project to hang notes on. */
async function withParents() {
  const f = sqlRepo()
  const ws = await f.repo.createWorkspace({ name: 'W', color: '#000000' })
  const client = await f.repo.createClient({ workspaceId: ws.id, name: 'C', color: '#ff0000' })
  const project = await f.repo.createProject({ workspaceId: ws.id, name: 'P', color: '#00ff00' })
  return { ...f, NEW: { ...NEW, workspaceId: ws.id }, client, project }
}

const NEW = {
  workspaceId: '',
  clientId: null,
  projectId: null,
  type: 'normal' as const,
  title: 'T',
  body: 'first',
  noteDate: '2026-12-17',
}

describe('notes in SQL', () => {
  it('stores the revision it made and no base for a new note', async () => {
    const { repo, NEW } = await withParents()
    const note = await repo.createNote(NEW)
    expect(stored(repo, note.id)).toEqual(
      expect.objectContaining({ body_rev: note.bodyRev, body_base: null, conflict_of: null }),
    )
  })

  it('stores the base revision it was given, not the stored one', async () => {
    const { repo, NEW } = await withParents()
    const note = await repo.createNote(NEW)
    const second = await repo.saveNoteBody(note.id, 'second', note.bodyRev)
    const third = await repo.saveNoteBody(note.id, 'third', note.bodyRev)
    expect(stored(repo, note.id)).toEqual(
      expect.objectContaining({ body: 'third', body_rev: third.bodyRev, body_base: note.bodyRev }),
    )
    expect(second.bodyRev).not.toBe(third.bodyRev)
  })

  it('leaves the row exactly as it is for the text it already holds', async () => {
    const { repo, advance, NEW } = await withParents()
    const note = await repo.createNote(NEW)
    const saved = await repo.saveNoteBody(note.id, 'second', note.bodyRev)
    const before = stored(repo, note.id)
    advance(5000)
    await repo.saveNoteBody(note.id, 'second', 'some-older-rev')
    await repo.saveNoteBody(note.id, 'second', saved.bodyRev)
    expect(stored(repo, note.id)).toEqual(before)
  })

  it('writes a move between a client and a project as one statement', async () => {
    const { repo, NEW, client, project } = await withParents()
    const note = await repo.createNote({ ...NEW, clientId: client.id })
    // a row with both is never visible, not even between two statements
    repo.database.exec(`CREATE TRIGGER no_both BEFORE UPDATE ON notes
      WHEN NEW.client_id IS NOT NULL AND NEW.project_id IS NOT NULL
      BEGIN SELECT RAISE(ABORT, 'both'); END`)
    await repo.updateNote(note.id, { clientId: null, projectId: project.id })
    expect(stored(repo, note.id)).toEqual(
      expect.objectContaining({ client_id: null, project_id: project.id }),
    )
  })

  it('never writes the type, the body or the revision for a patch', async () => {
    const { repo, advance, NEW } = await withParents()
    const note = await repo.createNote({ ...NEW, type: 'encrypted', body: envelope() })
    advance(1000)
    await repo.updateNote(note.id, { title: 'New title', noteDate: '2026-12-18' })
    expect(stored(repo, note.id)).toEqual({
      ...stored(repo, note.id),
      type: 'encrypted',
      body: note.body,
      body_rev: note.bodyRev,
      body_base: null,
      updated_at: '2026-12-17T10:00:01.000Z',
    })
  })

  it('lists a note of a type a newer app made, and does not rewrite its text', async () => {
    const { repo, NEW } = await withParents()
    const note = await repo.createNote(NEW)
    repo.database.prepare("UPDATE notes SET type = 'sketch' WHERE id = ?").run(note.id)
    expect((await repo.listNotes()).map((n) => n.type)).toEqual(['sketch'])
    await expect(repo.saveNoteBody(note.id, 'new', note.bodyRev)).rejects.toThrow('cannot change')
    expect(stored(repo, note.id).body).toBe('first')
  })
})

function envelope(): string {
  return JSON.stringify({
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
}
