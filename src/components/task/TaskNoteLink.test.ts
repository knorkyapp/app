import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import { __setRepository, getRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { useNotesStore } from '@/stores/notes'
import type { Task } from '@/domain/types'
import { seal } from '@/notes/testing/fakeNoteCipher'
import TaskNoteLink from './TaskNoteLink.vue'

const stub = { template: '<div />' }

async function mountLink(task: Partial<Task>) {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/notes/:id', component: stub }],
  })
  const wrapper = mount(TaskNoteLink, {
    props: { task: { id: 't1', ...task } as Task },
    global: { plugins: [router] },
  })
  await flushPromises()
  return wrapper
}

async function makeNote(type: 'normal' | 'encrypted', title: string) {
  const repo = await getRepository()
  const ws = await repo.createWorkspace({ name: 'W', color: '#000000' })
  return repo.createNote({
    workspaceId: ws.id,
    clientId: null,
    projectId: null,
    type,
    title,
    body: type === 'encrypted' ? seal('correct horse', 'x') : '',
    noteDate: '2026-12-17',
  })
}

describe('TaskNoteLink', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })
  afterEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('links a to-do to the note it was made from', async () => {
    const note = await makeNote('normal', 'Kickoff')
    const wrapper = await mountLink({ noteId: note.id })
    const link = wrapper.get('[data-test="task-note-link"] a')
    expect(link.text()).toBe('From note: Kickoff')
    expect(link.attributes('href')).toBe(`/notes/${note.id}`)
  })

  it('says it in German', async () => {
    i18n.global.locale.value = 'de'
    const note = await makeNote('normal', 'Auftakt')
    const wrapper = await mountLink({ noteId: note.id })
    expect(wrapper.get('a').text()).toBe('Aus Notiz: Auftakt')
  })

  it('shows an encrypted note’s title, which is readable', async () => {
    const note = await makeNote('encrypted', 'Vault')
    const wrapper = await mountLink({ noteId: note.id })
    expect(wrapper.get('a').text()).toBe('From note: Vault')
  })

  it('names an untitled note', async () => {
    const note = await makeNote('normal', '')
    const wrapper = await mountLink({ noteId: note.id })
    expect(wrapper.get('a').text()).toBe('From note: Untitled note')
  })

  it('shows nothing for a task without a note', async () => {
    await makeNote('normal', 'Kickoff')
    expect((await mountLink({ noteId: null })).find('[data-test="task-note-link"]').exists()).toBe(
      false,
    )
    expect((await mountLink({})).find('[data-test="task-note-link"]').exists()).toBe(false)
  })

  it('shows nothing when the note is gone', async () => {
    const note = await makeNote('normal', 'Kickoff')
    await useNotesStore().load()
    await (await getRepository()).deleteNote(note.id)
    const wrapper = await mountLink({ noteId: note.id })
    await useNotesStore().load()
    await flushPromises()
    expect(wrapper.find('[data-test="task-note-link"]').exists()).toBe(false)
  })
})
