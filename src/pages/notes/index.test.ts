import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { i18n } from '@/i18n'
import { __setRepository, getRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { useViewStore } from '@/stores/view'
import { useUiStore } from '@/stores/ui'
import { useNotesStore } from '@/stores/notes'
import { axeViolations } from '@/a11y/axeTesting'
import { seal } from '@/notes/testing/fakeNoteCipher'
import { settle } from '@/components/ui/dialogTesting'
import NotesPage from './index.vue'

vi.mock('@/composables/useBreadcrumbs', () => ({ useBreadcrumbs: () => {} }))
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
  const home = await repo.createWorkspace({ name: 'Home', color: '#00ff00' })
  const work = await repo.createWorkspace({ name: 'Work', color: '#0000ff' })
  const acme = await repo.createClient({ workspaceId: work.id, name: 'ACME', color: '#ff0000' })
  const site = await repo.createProject({
    workspaceId: work.id,
    clientId: acme.id,
    name: 'Website',
    color: '#ff0000',
  })
  const loose = await repo.createProject({
    workspaceId: work.id,
    clientId: null,
    name: 'Errands',
    color: '#00ff00',
  })
  const add = (over: Record<string, unknown>) =>
    repo.createNote({
      workspaceId: work.id,
      clientId: null,
      projectId: null,
      type: 'normal',
      title: 'Untitled',
      body: '',
      noteDate: '2026-12-17',
      ...over,
    } as Parameters<typeof repo.createNote>[0])
  const sealed = seal('correct horse', 'hidden words')
  await add({ title: 'Kickoff call', body: 'We agreed on the budget.' })
  await add({ title: 'Client wishes', clientId: acme.id, body: 'Logo in blue' })
  await add({ title: 'Site map', projectId: site.id, body: 'Pages and menus' })
  await add({ title: 'Shopping', projectId: loose.id })
  await add({ title: 'Vault', type: 'encrypted', body: sealed })
  await add({ title: 'Garden', workspaceId: home.id, body: 'Plant tomatoes' })
  return { home, work, acme, site, loose, sealed }
}

type World = Awaited<ReturnType<typeof seed>>

async function mountPage(select: (w: World) => string | null = (w) => w.work.id) {
  const w = await seed()
  useViewStore().selectWorkspace(select(w))
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/notes', component: NotesPage },
      { path: '/notes/:id', component: stub },
    ],
  })
  await router.push('/notes')
  await router.isReady()
  const wrapper = mount(NotesPage, {
    attachTo: document.body,
    global: { plugins: [router] },
  })
  await flushPromises()
  return { wrapper, router, w }
}

type Page = Awaited<ReturnType<typeof mountPage>>['wrapper']

/** Opens a filter's select box and picks the option with this text. */
async function pick(page: Page, testid: string, label: string) {
  await page.get(`[data-test="${testid}"]`).trigger('click')
  await settle()
  const option = [...document.querySelectorAll<HTMLElement>(`[data-test="${testid}-opt"]`)].find(
    (o) => o.textContent?.trim() === label,
  )
  option!.click()
  await flushPromises()
}
const titles = (page: Page) => page.findAll('[data-test="note-card-title"]').map((t) => t.text())

describe('Notes page', () => {
  let wrapper: Page | null = null
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
    i18n.global.locale.value = 'en'
  })

  it('shows the selected workspace’s notes as cards that link to the note', async () => {
    const m = await mountPage()
    wrapper = m.wrapper
    expect(titles(m.wrapper).sort()).toEqual(
      ['Client wishes', 'Kickoff call', 'Shopping', 'Site map', 'Vault'].sort(),
    )
    const link = m.wrapper.findAll('[data-test="note-card"]')[0]
    expect(link.attributes('href')).toMatch(/^\/notes\/.+/)
  })

  it('shows every workspace’s notes when none is selected', async () => {
    const m = await mountPage(() => null)
    wrapper = m.wrapper
    expect(titles(m.wrapper)).toContain('Garden')
    expect(titles(m.wrapper)).toContain('Kickoff call')
  })

  it('names the project or the client on a card', async () => {
    const m = await mountPage()
    wrapper = m.wrapper
    const cardOf = (title: string) =>
      m.wrapper
        .findAll('[data-test="note-card"]')
        .find((c) => c.get('[data-test="note-card-title"]').text() === title)!
    expect(cardOf('Site map').get('[data-test="note-card-context"]').text()).toBe('Website')
    expect(cardOf('Client wishes').get('[data-test="note-card-context"]').text()).toBe('ACME')
    expect(cardOf('Kickoff call').find('[data-test="note-card-context"]').exists()).toBe(false)
  })

  it('searches the title and the text of normal notes', async () => {
    const m = await mountPage()
    wrapper = m.wrapper
    const search = m.wrapper.get('[data-test="notes-search"]')
    await search.setValue('budget')
    expect(titles(m.wrapper)).toEqual(['Kickoff call'])
    await search.setValue('SHOPP')
    expect(titles(m.wrapper)).toEqual(['Shopping'])
    await search.setValue('nothing like this')
    expect(titles(m.wrapper)).toEqual([])
    expect(m.wrapper.find('[data-test="notes-no-matches"]').exists()).toBe(true)
  })

  it('searches only the title of an encrypted note, never its envelope', async () => {
    const m = await mountPage()
    wrapper = m.wrapper
    const search = m.wrapper.get('[data-test="notes-search"]')
    const inside = JSON.parse(m.w.sealed).data.slice(0, 12)
    await search.setValue(inside)
    expect(titles(m.wrapper)).toEqual([])
    await search.setValue('argon2id')
    expect(titles(m.wrapper)).toEqual([])
    await search.setValue('vault')
    expect(titles(m.wrapper)).toEqual(['Vault'])
  })

  it('says nothing about how encrypted notes are searched', async () => {
    const m = await mountPage()
    wrapper = m.wrapper
    expect(m.wrapper.text()).not.toContain('searched by title only')
    expect(m.wrapper.get('[data-test="notes-search"]').attributes('aria-describedby')).toBe(
      undefined,
    )
  })

  it('filters by client, with the notes of its projects, and by project', async () => {
    const m = await mountPage()
    wrapper = m.wrapper
    await pick(m.wrapper, 'notes-filter-client', 'ACME')
    expect(titles(m.wrapper).sort()).toEqual(['Client wishes', 'Site map'])
    await pick(m.wrapper, 'notes-filter-client', 'Errands')
    expect(titles(m.wrapper)).toEqual(['Shopping'])
    expect(m.wrapper.find('[data-test="notes-filter-project"]').exists()).toBe(false)
    await pick(m.wrapper, 'notes-filter-client', 'All clients and projects')
    expect(titles(m.wrapper)).toHaveLength(5)
  })

  it('keeps the filter in the address, so Back undoes it and a reload keeps it', async () => {
    const m = await mountPage()
    wrapper = m.wrapper
    await pick(m.wrapper, 'notes-filter-client', 'ACME')
    expect(m.router.currentRoute.value.query).toEqual({ client: m.w.acme.id })
    await pick(m.wrapper, 'notes-filter-client', 'Errands')
    expect(m.router.currentRoute.value.query).toEqual({ project: m.w.loose.id })
    m.router.back()
    await flushPromises()
    expect(titles(m.wrapper).sort()).toEqual(['Client wishes', 'Site map'])
    m.router.back()
    await flushPromises()
    expect(titles(m.wrapper)).toHaveLength(5)
  })

  it('a search changes the address without a step per letter', async () => {
    const m = await mountPage()
    wrapper = m.wrapper
    await m.router.push('/notes?client=' + m.w.acme.id) // a step to go back to
    await flushPromises()
    const search = m.wrapper.get('input[type="search"]')
    await search.setValue('S')
    await search.setValue('Sh')
    await flushPromises()
    expect(m.router.currentRoute.value.query).toEqual({ client: m.w.acme.id, q: 'Sh' })
    m.router.back()
    await flushPromises()
    expect(m.router.currentRoute.value.query).toEqual({})
  })

  it('filters with the same select boxes as the new-task dialog', async () => {
    const m = await mountPage()
    wrapper = m.wrapper
    expect(m.wrapper.find('select').exists()).toBe(false)
    expect(m.wrapper.get('[data-test="notes-filter-client"]').text()).toBe(
      'All clients and projects',
    )
    await pick(m.wrapper, 'notes-filter-client', 'ACME')
    expect(m.wrapper.get('[data-test="notes-filter-project"]').text()).toBe('All projects')
  })

  it('names its search field and turns autofill off', async () => {
    const m = await mountPage()
    wrapper = m.wrapper
    const el = m.wrapper.get('[data-test="notes-search"]')
    expect(el.attributes('name')).toBe('notes-search')
    expect(el.attributes('autocomplete')).toBe('off')
  })

  it('invites to the first note when there are none, and opens the dialog', async () => {
    setActivePinia(createPinia())
    const repo = createMemoryAdapter()
    __setRepository(repo)
    const ws = await repo.createWorkspace({ name: 'Home', color: '#00ff00' })
    useViewStore().selectWorkspace(ws.id)
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/notes', component: stub }],
    })
    await router.push('/notes')
    const page = (wrapper = mount(NotesPage, {
      attachTo: document.body,
      global: { plugins: [router] },
    }))
    await flushPromises()
    expect(page.get('[data-test="notes-empty"]').text()).toContain('No notes yet')
    await page.get('[data-test="notes-empty-new"]').trigger('click')
    await settle()
    expect(useUiStore().newNoteOpen).toBe(true)
    expect(document.querySelector('[data-test="new-note-modal"]')).not.toBeNull()
  })

  it('creates a note from the dialog and goes to its page', async () => {
    const m = await mountPage()
    wrapper = m.wrapper
    await m.wrapper.get('[data-test="notes-new"]').trigger('click')
    await settle()
    const title = document.querySelector<HTMLInputElement>('[data-test="note-title"]')!
    title.value = 'Fresh'
    title.dispatchEvent(new Event('input'))
    document.querySelector<HTMLButtonElement>('[data-test="note-create"]')!.click()
    await vi.waitFor(() => expect(m.router.currentRoute.value.path).toMatch(/^\/notes\/.+/))
    const [made] = useNotesStore().items.filter((n) => n.title === 'Fresh')
    expect(m.router.currentRoute.value.path).toBe(`/notes/${made.id}`)
    expect(made.workspaceId).toBe(m.w.work.id)
    expect(useUiStore().newNoteOpen).toBe(false)
  })

  it('is in German', async () => {
    i18n.global.locale.value = 'de'
    const m = await mountPage()
    wrapper = m.wrapper
    expect(m.wrapper.get('h1').text()).toBe('Notizen')
    expect(m.wrapper.get('[data-test="notes-new"]').text()).toBe('Neue Notiz')
  })

  it('has nothing axe finds wrong', async () => {
    const m = await mountPage()
    wrapper = m.wrapper
    expect(await axeViolations(m.wrapper.element)).toEqual([])
  })
})
