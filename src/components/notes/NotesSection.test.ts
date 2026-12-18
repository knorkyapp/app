import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import { __setRepository, getRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { useViewStore } from '@/stores/view'
import { defaultProjectId } from '@/domain/defaultProject'
import { axeViolations } from '@/a11y/axeTesting'
import { seal } from '@/notes/testing/fakeNoteCipher'
import { settle } from '@/components/ui/dialogTesting'
import NotesSection from './NotesSection.vue'

vi.mock('@/notes/crypto/noteCipher', async (original) => {
  const fake = await import('@/notes/testing/fakeNoteCipher')
  return {
    ...(await original<typeof import('@/notes/crypto/noteCipher')>()),
    createNoteKey: fake.createNoteKey,
    encryptNote: fake.encryptNote,
  }
})

const stub = { template: '<div />' }

async function seed() {
  const repo = await getRepository()
  const work = await repo.createWorkspace({ name: 'Work', color: '#0000ff' })
  const acme = await repo.createClient({ workspaceId: work.id, name: 'ACME', color: '#ff0000' })
  const globex = await repo.createClient({ workspaceId: work.id, name: 'Globex', color: '#ff0000' })
  const site = await repo.createProject({
    workspaceId: work.id,
    clientId: acme.id,
    name: 'Website',
    color: '#ff0000',
  })
  const app = await repo.createProject({
    workspaceId: work.id,
    clientId: acme.id,
    name: 'App',
    color: '#ff0000',
  })
  const loose = await repo.createProject({
    workspaceId: work.id,
    clientId: null,
    name: 'Errands',
    color: '#00ff00',
  })
  let day = 0
  const add = (over: Record<string, unknown>) =>
    repo.createNote({
      workspaceId: work.id,
      clientId: null,
      projectId: null,
      type: 'normal',
      title: 'Untitled',
      body: '',
      noteDate: `2026-11-${String(10 + day++).padStart(2, '0')}`,
      ...over,
    } as Parameters<typeof repo.createNote>[0])
  return { repo, work, acme, globex, site, app, loose, add }
}

type World = Awaited<ReturnType<typeof seed>>

async function mountSection(
  select: (w: World, view: ReturnType<typeof useViewStore>) => void | Promise<void>,
) {
  const w = await seed()
  const view = useViewStore()
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: stub },
      { path: '/notes', component: stub },
      { path: '/notes/:id', component: stub },
    ],
  })
  await router.push('/')
  await router.isReady()
  await w.add({}) // a note of no one: never in a section
  await select(w, view)
  const wrapper = mount(NotesSection, { attachTo: document.body, global: { plugins: [router] } })
  await flushPromises()
  return { wrapper, router, w, view }
}

const titles = (wrapper: ReturnType<typeof mount>) =>
  wrapper.findAll('[data-test="note-card-title"]').map((t) => t.text())

describe('the notes section of the tasks page', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })
  afterEach(() => {
    document.body.innerHTML = ''
    i18n.global.locale.value = 'en'
  })

  it('shows nothing while no client and no project is selected', async () => {
    const { wrapper } = await mountSection(() => {})
    expect(wrapper.find('[data-test="notes-section"]').exists()).toBe(false)
  })

  it('holds the selected client’s notes and its projects’, newest first, and no one else’s', async () => {
    const { wrapper } = await mountSection(async (w, view) => {
      await w.add({ title: 'Old client note', clientId: w.acme.id })
      await w.add({ title: 'Site note', projectId: w.site.id })
      await w.add({ title: 'Globex note', clientId: w.globex.id })
      await w.add({ title: 'Loose note', projectId: w.loose.id })
      await w.add({ title: 'New client note', clientId: w.acme.id })
      view.selectClient(w.acme.id)
    })
    expect(titles(wrapper)).toEqual(['New client note', 'Site note', 'Old client note'])
    // a project's note says which project it is of; the client's own say nothing
    expect(wrapper.findAll('[data-test="note-card-context"]').map((c) => c.text())).toEqual([
      'Website',
    ])
    expect(wrapper.find('[data-test="notes-section-all"]').text()).toBe('All notes')
    expect(wrapper.find('h2').text()).toBe('Notes')
  })

  it('holds only the selected project’s notes once a project tab is picked', async () => {
    const { wrapper } = await mountSection(async (w, view) => {
      await w.add({ title: 'Client note', clientId: w.acme.id })
      await w.add({ title: 'Site note', projectId: w.site.id })
      await w.add({ title: 'App note', projectId: w.app.id })
      view.selectClient(w.acme.id)
      view.selectProject(w.site.id)
    })
    expect(titles(wrapper)).toEqual(['Site note'])
  })

  it('treats a client’s “No project” as the client', async () => {
    const { wrapper } = await mountSection(async (w, view) => {
      await w.add({ title: 'Client note', clientId: w.acme.id })
      await w.add({ title: 'Site note', projectId: w.site.id })
      view.selectClient(w.acme.id)
      view.selectProject(defaultProjectId(w.acme.id))
    })
    expect(titles(wrapper)).toEqual(['Site note', 'Client note'])
  })

  it('holds a loose project’s notes', async () => {
    const { wrapper } = await mountSection(async (w, view) => {
      await w.add({ title: 'Shopping', projectId: w.loose.id })
      view.selectLooseProject(w.loose.id)
    })
    expect(titles(wrapper)).toEqual(['Shopping'])
  })

  it('shows six cards at most, and an encrypted one without its text', async () => {
    const sealed = seal('correct horse', 'hidden words')
    const { wrapper } = await mountSection(async (w, view) => {
      for (let n = 1; n <= 7; n++) await w.add({ title: `Note ${n}`, clientId: w.acme.id })
      await w.add({ title: 'Vault', type: 'encrypted', clientId: w.acme.id, body: sealed })
      view.selectClient(w.acme.id)
    })
    expect(titles(wrapper)).toEqual(['Vault', 'Note 7', 'Note 6', 'Note 5', 'Note 4', 'Note 3'])
    expect(wrapper.html()).not.toContain('hidden words')
    expect(wrapper.find('[data-test="note-card-lock"]').exists()).toBe(true)
  })

  it('is only the New note button when there are no notes', async () => {
    const { wrapper } = await mountSection((w, view) => view.selectClient(w.globex.id))
    expect(wrapper.find('[data-test="notes-section"]').exists()).toBe(true)
    expect(wrapper.find('h2').exists()).toBe(false)
    expect(wrapper.find('[data-test="notes-grid"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="notes-section-all"]').exists()).toBe(false)
    expect(wrapper.findAll('button')).toHaveLength(1)
    expect(wrapper.find('[data-test="notes-section-new"]').text()).toBe('New note')
  })

  it('makes a note for the selected client, and opens it', async () => {
    const { wrapper, router, w } = await mountSection((w, view) => view.selectClient(w.acme.id))
    await wrapper.find('[data-test="notes-section-new"]').trigger('click')
    await settle()
    const select = (name: string) =>
      document.querySelector<HTMLSelectElement>(`[data-test="${name}"]`)!
    expect(select('note-client').value).toBe(w.acme.id)
    expect(select('note-project').value).toBe('')

    document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    await vi.waitFor(async () => expect((await w.repo.listNotes()).length).toBe(2))
    const made = (await w.repo.listNotes()).find((n) => n.clientId === w.acme.id)!
    expect(made).toMatchObject({ projectId: null, workspaceId: w.work.id })
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe(`/notes/${made.id}`))
  })

  it('makes a note for the selected project', async () => {
    const { wrapper, w } = await mountSection(async (w, view) => {
      view.selectClient(w.acme.id)
      view.selectProject(w.site.id)
    })
    await wrapper.find('[data-test="notes-section-new"]').trigger('click')
    await settle()
    expect(document.querySelector<HTMLSelectElement>('[data-test="note-project"]')!.value).toBe(
      w.site.id,
    )
    expect(document.querySelector<HTMLSelectElement>('[data-test="note-client"]')!.value).toBe('')
    document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    await vi.waitFor(async () => expect((await w.repo.listNotes()).length).toBe(2))
    expect((await w.repo.listNotes()).find((n) => n.projectId === w.site.id)).toBeTruthy()
  })

  it('has no accessibility violations', async () => {
    const { wrapper } = await mountSection(async (w, view) => {
      await w.add({ title: 'Client note', clientId: w.acme.id })
      view.selectClient(w.acme.id)
    })
    expect(await axeViolations(wrapper.element as HTMLElement)).toEqual([])
  })
})
