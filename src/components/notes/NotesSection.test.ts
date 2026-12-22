import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import { __setRepository, getRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { useViewStore } from '@/stores/view'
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

let mounted: ReturnType<typeof mount> | null = null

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
  mounted = wrapper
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
    // before the page is cleared: a dialog still closing would look for its place in it
    mounted?.unmount()
    mounted = null
    document.body.innerHTML = ''
    i18n.global.locale.value = 'en'
  })

  it('holds every note of the selected client, its projects’ too, newest first', async () => {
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
  })

  it('narrows the client’s notes to the project its pill picked', async () => {
    const { wrapper, view, w } = await mountSection(async (w, view) => {
      await w.add({ title: 'Client note', clientId: w.acme.id })
      await w.add({ title: 'App note', projectId: w.app.id })
      await w.add({ title: 'Site note', projectId: w.site.id })
      view.selectClient(w.acme.id)
      view.showTab('notes')
      view.toggleProject(w.app.id)
    })
    expect(titles(wrapper)).toEqual(['App note'])
    // the pill names the project already: the card does not repeat it
    expect(wrapper.find('[data-test="note-card-context"]').exists()).toBe(false)
    // "No project": the client's own notes
    view.toggleProject(`${w.acme.id}:no-project`)
    await flushPromises()
    expect(titles(wrapper)).toEqual(['Client note'])
    // picked again, it lets go: every note of the client
    view.toggleProject(`${w.acme.id}:no-project`)
    await flushPromises()
    expect(titles(wrapper)).toEqual(['Site note', 'App note', 'Client note'])
  })

  it('makes a new note in the project its pill picked', async () => {
    const { wrapper } = await mountSection((w, view) => {
      view.selectClient(w.acme.id)
      view.toggleProject(w.app.id)
    })
    await wrapper.find('[data-test="notes-section-new"]').trigger('click')
    await settle()
    expect(document.querySelector('[data-test="note-project"]')!.textContent).toContain('App')
  })

  it('holds a loose project’s notes', async () => {
    const { wrapper } = await mountSection(async (w, view) => {
      await w.add({ title: 'Shopping', projectId: w.loose.id })
      view.selectLooseProject(w.loose.id)
    })
    expect(titles(wrapper)).toEqual(['Shopping'])
    expect(wrapper.find('[data-test="note-card-context"]').exists()).toBe(false)
  })

  it('shows every card, and an encrypted one without its text', async () => {
    const sealed = seal('correct horse', 'hidden words')
    const { wrapper } = await mountSection(async (w, view) => {
      for (let n = 1; n <= 7; n++) await w.add({ title: `Note ${n}`, clientId: w.acme.id })
      await w.add({ title: 'Vault', type: 'encrypted', clientId: w.acme.id, body: sealed })
      view.selectClient(w.acme.id)
    })
    expect(titles(wrapper)).toHaveLength(8)
    expect(titles(wrapper)[0]).toBe('Vault')
    expect(wrapper.html()).not.toContain('hidden words')
    expect(wrapper.find('[data-test="note-card-lock"]').exists()).toBe(true)
  })

  it('says there are none yet, beside the New note button', async () => {
    const { wrapper } = await mountSection((w, view) => view.selectClient(w.globex.id))
    expect(wrapper.find('[data-test="notes-grid"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="notes-section-empty"]').text()).toContain('No notes yet.')
    expect(wrapper.find('[data-test="notes-section-new"]').text()).toBe('New note')
  })

  it('makes the client’s own note, on its “No project”, and opens it', async () => {
    const { wrapper, router, w } = await mountSection((w, view) => view.selectClient(w.acme.id))
    await wrapper.find('[data-test="notes-section-new"]').trigger('click')
    await settle()
    const pill = (name: string) => document.querySelector(`[data-test="${name}"]`)!
    expect(pill('note-client').textContent).toContain('ACME')
    expect(pill('note-project').textContent).toContain('No project')

    document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    await vi.waitFor(async () => expect((await w.repo.listNotes()).length).toBe(2))
    const made = (await w.repo.listNotes()).find((n) => n.clientId === w.acme.id)!
    expect(made).toMatchObject({ projectId: null, workspaceId: w.work.id })
    await vi.waitFor(() => expect(router.currentRoute.value.path).toBe(`/notes/${made.id}`))
  })

  it('makes a note for the loose project that is open', async () => {
    const { wrapper, w } = await mountSection((w, view) => view.selectLooseProject(w.loose.id))
    await wrapper.find('[data-test="notes-section-new"]').trigger('click')
    await settle()
    expect(document.querySelector('[data-test="note-project"]')!.textContent).toContain('Errands')
    document.querySelector('form')!.dispatchEvent(new Event('submit', { cancelable: true }))
    await vi.waitFor(async () => expect((await w.repo.listNotes()).length).toBe(2))
    expect((await w.repo.listNotes()).find((n) => n.projectId === w.loose.id)).toBeTruthy()
  })

  it('has no accessibility violations', async () => {
    const { wrapper } = await mountSection(async (w, view) => {
      await w.add({ title: 'Client note', clientId: w.acme.id })
      view.selectClient(w.acme.id)
    })
    expect(await axeViolations(wrapper.element as HTMLElement)).toEqual([])
  })
})
