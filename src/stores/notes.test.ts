// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { __setRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import type { Repository } from '@/storage/Repository'
import type { NewNote } from '@/domain/notes'
import { useNotesStore } from './notes'
import { useProjectsStore } from './projects'

async function setup() {
  const repo = createMemoryAdapter()
  __setRepository(repo)
  const ws = await repo.createWorkspace({ name: 'W', color: '#000000' })
  const client = await repo.createClient({ workspaceId: ws.id, name: 'C', color: '#ff0000' })
  const other = await repo.createClient({ workspaceId: ws.id, name: 'O', color: '#ff0000' })
  const project = await repo.createProject({
    workspaceId: ws.id,
    clientId: client.id,
    name: 'P',
    color: '#00ff00',
  })
  const otherProject = await repo.createProject({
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
    title: 'T',
    body: 'text',
    noteDate: '2026-12-17',
    ...over,
  })
  await useProjectsStore().loadAll()
  return { repo, client, other, project, otherProject, note }
}

describe('the notes store', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('two loads that finish in the opposite order leave the newer list', async () => {
    const { repo, note } = await setup()
    const notes = useNotesStore()
    const list = repo.listNotes.bind(repo)
    const answers: (() => void)[] = []
    repo.listNotes = async () => {
      const rows = await list()
      await new Promise<void>((resolve) => answers.push(resolve))
      return rows
    }
    const older = notes.load()
    await new Promise((resolve) => setTimeout(resolve, 0))
    await repo.createNote(note())
    const newer = notes.load()
    await new Promise((resolve) => setTimeout(resolve, 0))
    answers[1]()
    await newer
    answers[0]()
    await older
    expect(notes.items).toHaveLength(1)
    expect(notes.loaded).toBe(true)
  })

  it('is not loaded until it has read, and then lists what is stored', async () => {
    const { repo, note } = await setup()
    await repo.createNote(note())
    const notes = useNotesStore()
    expect(notes.loaded).toBe(false)
    await notes.load()
    expect(notes.loaded).toBe(true)
    expect(notes.items).toHaveLength(1)
  })

  it('shows its own writes at once', async () => {
    const { note } = await setup()
    const notes = useNotesStore()
    const created = await notes.create(note())
    expect(notes.items.map((n) => n.id)).toEqual([created.id])
    await notes.update(created.id, { title: 'Renamed' })
    expect(notes.items[0].title).toBe('Renamed')
    await notes.saveBody(created.id, 'second', created.bodyRev)
    expect(notes.items[0].body).toBe('second')
    await notes.remove(created.id)
    expect(notes.items).toEqual([])
  })

  it('rethrows a refused write and keeps what it showed', async () => {
    const { note, client, project } = await setup()
    const notes = useNotesStore()
    await notes.create(note())
    await expect(
      notes.create(note({ clientId: client.id, projectId: project.id })),
    ).rejects.toThrow('not both')
    expect(notes.items).toHaveLength(1)
  })

  it('rethrows a refused update, save and remove and keeps the list', async () => {
    const { note, client, project } = await setup()
    const notes = useNotesStore()
    const created = await notes.create(note({ clientId: client.id }))
    const before = JSON.parse(JSON.stringify(notes.items))
    await expect(notes.update(created.id, { projectId: project.id })).rejects.toThrow('not both')
    await expect(notes.update('missing', { title: 'x' })).rejects.toThrow('not found')
    await expect(notes.saveBody('missing', 'x', created.bodyRev)).rejects.toThrow('not found')
    await expect(notes.saveBody(created.id, 'x', '')).rejects.toThrow()
    await expect(notes.remove('missing')).rejects.toThrow('not found')
    expect(notes.items).toEqual(before)
  })

  it('completes a client’s list by itself once the projects arrive', async () => {
    const { note, client, project } = await setup()
    useProjectsStore().lookup = new Map()
    const notes = useNotesStore()
    const own = await notes.create(note({ clientId: client.id }))
    const inProject = await notes.create(note({ projectId: project.id }))
    expect(notes.forClient(client.id).map((n) => n.id)).toEqual([own.id])
    await useProjectsStore().loadAll()
    expect(
      notes
        .forClient(client.id)
        .map((n) => n.id)
        .sort(),
    ).toEqual([own.id, inProject.id].sort())
  })

  it('gives a client its own notes and its projects’, a project only its own', async () => {
    const { note, client, project, other, otherProject } = await setup()
    const notes = useNotesStore()
    const own = await notes.create(note({ title: 'own', clientId: client.id }))
    const inProject = await notes.create(note({ title: 'project', projectId: project.id }))
    await notes.create(note({ title: 'loose' }))
    await notes.create(note({ title: 'other', clientId: other.id }))
    await notes.create(note({ title: 'other project', projectId: otherProject.id }))
    expect(
      notes
        .forClient(client.id)
        .map((n) => n.id)
        .sort(),
    ).toEqual([own.id, inProject.id].sort())
    expect(notes.forProject(project.id).map((n) => n.id)).toEqual([inProject.id])
  })

  it('marks a failed read and keeps the old list', async () => {
    const { repo, note } = await setup()
    const notes = useNotesStore()
    await notes.create(note())
    const broken: Repository = { ...repo, listNotes: () => Promise.reject(new Error('disk')) }
    __setRepository(broken)
    await notes.load()
    expect(notes.failed).toBe(true)
    expect(notes.loaded).toBe(true)
    expect(notes.items).toHaveLength(1)
  })

  it('re-reads after a sync only once a screen has asked for the notes', async () => {
    const { repo, note } = await setup()
    const list = vi.spyOn(repo, 'listNotes')
    const notes = useNotesStore()

    await notes.reload()
    expect(list).not.toHaveBeenCalled()

    await notes.load()
    await repo.createNote(note({ title: 'From another device' }))
    await notes.reload()
    expect(notes.items.map((n) => n.title)).toEqual(['From another device'])
  })
})
