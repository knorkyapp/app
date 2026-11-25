import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { i18n } from '@/i18n'
import GuestPage from './GuestPage.vue'

/** What the server sends: its names, and a due date on one to-do. */
const VIEW = {
  project: 'Garden',
  color: '#2a9d8f',
  guest: 'Anna',
  guests: ['Ben Ott', 'Anna'],
  tasks: [
    { id: 't1', title: 'Buy soil', done: false, due_date: '2020-02-03' },
    { id: 't2', title: 'Plant roses', done: true, due_date: null },
  ],
}

const fetchMock = vi.fn()

function answer(status: number, body?: unknown) {
  return { ok: status < 400, status, json: async () => body } as Response
}

/** The server: the view, a new task echoing its title, a rename, and done or open. */
function server() {
  fetchMock.mockImplementation(async (_url: string, init: RequestInit) => {
    if (init.method === 'POST') {
      const { title } = JSON.parse(String(init.body)) as { title: string }
      return answer(200, { task: { id: 'new', title, done: false, due_date: null } })
    }
    if (init.method === 'PUT' && _url.endsWith('/title')) {
      const { title } = JSON.parse(String(init.body)) as { title: string }
      return answer(200, { task: { title: title.trim() } })
    }
    if (init.method === 'PUT') return answer(200, {})
    if (_url.endsWith('/share/project/tasks/t1')) {
      return answer(200, {
        task: {
          ...VIEW.tasks[0],
          notes: 'Peat-free',
          created_at: '2026-11-01T08:00:00.000Z',
          completed_at: null,
        },
      })
    }
    return answer(200, VIEW)
  })
}

async function mountPage() {
  const wrapper = mount(GuestPage)
  await flushPromises()
  return wrapper
}

const titles = (wrapper: ReturnType<typeof mount>, list: string) =>
  wrapper.findAll(`[data-test="${list}"] [data-test="task-title"]`).map((t) => t.text())

describe('GuestPage', () => {
  beforeEach(() => {
    fetchMock.mockReset()
    vi.stubGlobal('fetch', fetchMock)
    window.location.hash = '#knp_token'
    i18n.global.locale.value = 'en'
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    window.location.hash = ''
  })

  it('shows everyone invited, as avatars with names, the reader marked', async () => {
    server()
    const wrapper = await mountPage()
    const people = wrapper.findAll('[data-test="guest-person"]')
    expect(people.map((p) => p.get('.avatar').text())).toEqual(['BO', 'A'])
    expect(people.map((p) => p.get('.name').text())).toEqual(['Ben Ott', 'Anna'])
    expect(people[0].text()).not.toContain('(you)')
    expect(people[1].text()).toContain('(you)')
    expect(wrapper.get('[data-test="guest-people"]').attributes('aria-label')).toBe(
      'Invited to this project',
    )
  })

  it('shows the guest alone when an older server sends no list', async () => {
    const older: Partial<typeof VIEW> = { ...VIEW }
    delete older.guests
    fetchMock.mockResolvedValue(answer(200, older))
    const wrapper = await mountPage()
    const people = wrapper.findAll('[data-test="guest-person"]')
    expect(people.map((p) => p.get('.name').text())).toEqual(['Anna'])
  })

  it('greets the guest and lists open to-dos before done ones', async () => {
    server()
    const wrapper = await mountPage()
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toMatch(/\/share\/project$/)
    expect(String(url)).not.toContain('knp_token')
    expect(init.headers.Authorization).toBe('Bearer knp_token')
    expect(wrapper.get('[data-test="guest-project"]').text()).toBe('Garden')
    expect(wrapper.get('[data-test="guest-hello"]').text()).toContain('Hello Anna')
    expect(titles(wrapper, 'guest-open')).toEqual(['Buy soil'])
    expect(titles(wrapper, 'guest-done')).toEqual(['Plant roses'])
  })

  it('folds the done list under a pill with its count, as the app does', async () => {
    server()
    const wrapper = mount(GuestPage, { attachTo: document.body })
    await flushPromises()
    const fold = wrapper.get('[data-test="guest-done-fold"]')
    const list = () => wrapper.get('[data-test="guest-done"] ul')
    expect(fold.text()).toContain('Done')
    expect(fold.text()).toContain('1')
    expect(fold.attributes('aria-expanded')).toBe('false')
    expect(list().isVisible()).toBe(false)
    // the open list never folds
    expect(wrapper.find('[data-test="guest-open-fold"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="guest-open"] ul').isVisible()).toBe(true)

    await fold.trigger('click')
    expect(fold.attributes('aria-expanded')).toBe('true')
    expect(list().isVisible()).toBe(true)
    wrapper.unmount()
    document.body.innerHTML = ''
  })

  it('shows the due date of a to-do on its card', async () => {
    server()
    const wrapper = await mountPage()
    const due = wrapper.findAll('[data-test="guest-todo"] [data-test="task-due"]')
    expect(due).toHaveLength(1)
    expect(due[0].text()).toContain('Overdue')
  })

  it('hangs a sub-to-do under its to-do, and folds it away from the head', async () => {
    fetchMock.mockResolvedValue(
      answer(200, {
        ...VIEW,
        tasks: [
          { id: 't1', title: 'Buy soil', done: false, due_date: null, parent_id: null },
          { id: 't3', title: 'Peat-free', done: false, due_date: null, parent_id: 't1' },
          { id: 't4', title: 'Sow seeds', done: false, due_date: null, parent_id: null },
        ],
      }),
    )
    const wrapper = await mountPage()
    expect(titles(wrapper, 'guest-open')).toEqual(['Buy soil', 'Peat-free', 'Sow seeds'])
    const depth = (i: number) =>
      wrapper.findAll('[data-test="guest-todo"]')[i].attributes('style') ?? ''
    expect(depth(1)).toContain('--depth: 1')
    expect(depth(2)).toContain('--depth: 0')

    const fold = wrapper.get('[data-test="guest-open"] [data-test="collapse-group"]')
    expect(fold.text()).toContain('1')
    await fold.trigger('click')
    expect(titles(wrapper, 'guest-open')).toEqual(['Buy soil', 'Sow seeds'])
    await wrapper.get('[data-test="collapse-group"]').trigger('click')
    expect(titles(wrapper, 'guest-open')).toEqual(['Buy soil', 'Peat-free', 'Sow seeds'])
  })

  it('keeps a done to-do in the tree, crossed out, while it holds open ones', async () => {
    fetchMock.mockResolvedValue(
      answer(200, {
        ...VIEW,
        tasks: [
          { id: 'a', title: 'Garden', done: false, due_date: null, parent_id: null },
          { id: 'c', title: 'Water', done: false, due_date: null, parent_id: 'b' },
          { id: 'b', title: 'Dig', done: true, due_date: null, parent_id: 'a' },
          { id: 'e', title: 'Rake', done: true, due_date: null, parent_id: 'a' },
        ],
      }),
    )
    const wrapper = await mountPage()
    // Rake holds nothing open: it is only in the done list
    expect(titles(wrapper, 'guest-open')).toEqual(['Garden', 'Dig', 'Water'])
    const cards = wrapper.findAll('[data-test="guest-open"] [data-test="guest-todo"]')
    expect(cards[1].classes()).toContain('done')
    expect(cards[1].attributes('style')).toContain('--depth: 1')
    expect(cards[2].attributes('style')).toContain('--depth: 2')
    // and the done list has it as well
    expect(titles(wrapper, 'guest-done')).toEqual(['Dig', 'Rake'])
  })

  it('adds a to-do on top and clears the field', async () => {
    server()
    const wrapper = await mountPage()
    await wrapper.get('[data-test="guest-new"]').setValue('  Water the roses ')
    await wrapper.get('form').trigger('submit')
    await flushPromises()
    const post = fetchMock.mock.calls.find(([, init]) => init.method === 'POST')!
    expect(post[0]).toMatch(/\/share\/project\/tasks$/)
    expect(JSON.parse(post[1].body)).toEqual({ title: 'Water the roses' })
    expect(titles(wrapper, 'guest-open')).toEqual(['Water the roses', 'Buy soil'])
    expect((wrapper.get('[data-test="guest-new"]').element as HTMLInputElement).value).toBe('')
  })

  it('ticks a to-do done and moves it to the done list', async () => {
    server()
    const wrapper = await mountPage()
    const done = wrapper.get('[data-test="guest-open"] [data-test="done"]')
    expect(done.attributes('aria-label')).toBe('Mark done')
    await done.trigger('click')
    await flushPromises()
    const put = fetchMock.mock.calls.find(([, init]) => init.method === 'PUT')!
    expect(put[0]).toMatch(/\/share\/project\/tasks\/t1\/done$/)
    expect(JSON.parse(put[1].body)).toEqual({ done: true })
    expect(wrapper.find('[data-test="guest-open"]').exists()).toBe(false)
    expect(titles(wrapper, 'guest-done')).toEqual(['Buy soil', 'Plant roses'])
  })

  it('renames a to-do from its pencil, and keeps the name the server stored', async () => {
    server()
    const wrapper = await mountPage()
    await wrapper.get('[data-test="guest-open"] [data-test="rename-task"]').trigger('click')
    const field = wrapper.get('[data-test="edit-title"]')
    await field.setValue('  Buy compost ')
    await field.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    const put = fetchMock.mock.calls.find(([url]) => String(url).endsWith('/title'))!
    expect(put[0]).toMatch(/\/share\/project\/tasks\/t1\/title$/)
    expect(JSON.parse(put[1].body)).toEqual({ title: 'Buy compost' })
    expect(titles(wrapper, 'guest-open')).toEqual(['Buy compost'])
  })

  it('says so when a change was not saved, and keeps the list as it was', async () => {
    server()
    const wrapper = await mountPage()
    fetchMock.mockResolvedValue(answer(500, {}))
    await wrapper.get('[data-test="guest-open"] [data-test="done"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-test="guest-problem"]').text()).toContain('not saved')
    expect(titles(wrapper, 'guest-open')).toEqual(['Buy soil'])
  })

  it('opens a to-do from its button or a click on the card, read only', async () => {
    server()
    const wrapper = mount(GuestPage, { attachTo: document.body })
    await flushPromises()

    await wrapper.get('[data-test="guest-open"] [data-test="guest-open-details"]').trigger('click')
    await vi.dynamicImportSettled()
    await flushPromises()
    const [url, init] = fetchMock.mock.calls.at(-1)!
    expect(url).toMatch(/\/share\/project\/tasks\/t1$/)
    expect(init.method).toBeUndefined()
    expect(init.headers.Authorization).toBe('Bearer knp_token')
    const dialog = document.querySelector('[data-test="guest-details"]')
    expect(dialog?.textContent).toContain('Peat-free')
    // read only: nothing in it to type into or tick
    expect(dialog?.querySelector('input, textarea, [contenteditable]')).toBeNull()
    ;(document.querySelector('[data-test="guest-details-close"]') as HTMLButtonElement).click()
    await flushPromises()
    expect(document.querySelector('[data-test="guest-details"]')).toBeNull()

    // the card itself opens it too
    await wrapper.get('[data-test="guest-open"] [data-test="guest-todo"]').trigger('click')
    await flushPromises()
    expect(document.querySelector('[data-test="guest-details"]')).not.toBeNull()
    ;(document.querySelector('[data-test="guest-details-close"]') as HTMLButtonElement).click()
    await flushPromises()

    // but not from its pencil, which renames, nor while the title is edited
    await wrapper.get('[data-test="guest-open"] [data-test="rename-task"]').trigger('click')
    await wrapper.get('[data-test="guest-open"] [data-test="guest-todo"]').trigger('click')
    await flushPromises()
    expect(document.querySelector('[data-test="guest-details"]')).toBeNull()
    expect(wrapper.find('[data-test="edit-title"]').exists()).toBe(true)
    wrapper.unmount()
    document.body.innerHTML = ''
  })

  it('says the link does not work when the server does not know it', async () => {
    fetchMock.mockResolvedValue(answer(404, {}))
    const wrapper = await mountPage()
    expect(wrapper.find('[data-test="share-gone"]').exists()).toBe(true)
  })
})
