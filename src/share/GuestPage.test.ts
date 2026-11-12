import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { i18n } from '@/i18n'
import GuestPage from './GuestPage.vue'
import type { GuestView } from './useGuestPage'

const VIEW: GuestView = {
  project: 'Garden',
  color: '#2a9d8f',
  guest: 'Anna',
  tasks: [
    { id: 't1', title: 'Buy soil', done: false },
    { id: 't2', title: 'Plant roses', done: true },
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
      return answer(200, { task: { id: 'new', title, done: false } })
    }
    if (init.method === 'PUT' && _url.endsWith('/title')) {
      const { title } = JSON.parse(String(init.body)) as { title: string }
      return answer(200, { task: { title: title.trim() } })
    }
    if (init.method === 'PUT') return answer(200, {})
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

  it('says the link does not work when the server does not know it', async () => {
    fetchMock.mockResolvedValue(answer(404, {}))
    const wrapper = await mountPage()
    expect(wrapper.find('[data-test="share-gone"]').exists()).toBe(true)
  })
})
