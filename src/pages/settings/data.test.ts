import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

let answers: Record<string, unknown | (() => unknown)> = {}

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
    const answer =
      typeof answers[cmd] === 'function'
        ? (answers[cmd] as (a?: unknown) => unknown)(args)
        : answers[cmd]
    if (answer === undefined) throw new Error(`unexpected command: ${cmd}`)
    return answer
  }),
}))

let dialogFolder: string | symbol | null = null
vi.mock('@tauri-apps/plugin-dialog', () => ({
  open: vi.fn(async () => dialogFolder),
}))

let tauri = true
vi.mock('@/storage', () => ({ isTauri: () => tauri }))

async function mountPage() {
  setActivePinia(createPinia())
  const DataSettings = (await import('./data.vue')).default
  const wrapper = mount(DataSettings)
  await flushPromises()
  return wrapper
}

describe('Settings › Data', () => {
  beforeEach(() => {
    answers = { get_db_path: '/old/data.db', pending_db_move: null }
    dialogFolder = '/new'
    tauri = true
  })

  it('shows the current path and no pending-restart notice by default', async () => {
    const wrapper = await mountPage()
    expect(wrapper.find('.path').text()).toBe('/old/data.db')
    expect(wrapper.find('[data-test="pending-restart"]').exists()).toBe(false)
  })

  /**
   * The move stays scheduled on the backend after the page unmounts, so the
   * page asks `pending_db_move` on every mount rather than relying on what
   * `set_db_path` told it once.
   */
  it('shows the pending-restart notice again on remount when a move is already scheduled', async () => {
    answers.pending_db_move = '/new/data.db'
    const wrapper = await mountPage()

    const notice = wrapper.find('[data-test="pending-restart"]')
    expect(notice.exists()).toBe(true)
    expect(notice.text()).toContain('/new/data.db')
  })

  /**
   * `set_db_path`'s `Same` decision clears a previously scheduled move on
   * the backend (`DbPathStore::clear_pending_move`), the only way to undo
   * one. The page must reflect that immediately, not keep showing a notice
   * for a move the backend just cancelled.
   */
  it('clears an already-shown pending-restart notice once the same folder is chosen again', async () => {
    answers.pending_db_move = '/somewhere-else/data.db'
    answers.set_db_path = { path: '/old/data.db', pendingRestart: false }
    const wrapper = await mountPage()
    expect(wrapper.find('[data-test="pending-restart"]').exists()).toBe(true)

    await wrapper.find('[data-test="change-db"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="pending-restart"]').exists()).toBe(false)
  })

  it('shows the current, unmoved path and no notice when the folder is unchanged', async () => {
    answers.set_db_path = { path: '/old/data.db', pendingRestart: false }
    const wrapper = await mountPage()

    await wrapper.find('[data-test="change-db"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('.path').text()).toBe('/old/data.db')
    expect(wrapper.find('[data-test="pending-restart"]').exists()).toBe(false)
  })

  /**
   * `set_db_path` only schedules a move (it cannot finish one in-session once
   * sync has ever connected; see `commands::set_db_path`'s doc), so the page
   * must say a restart is needed rather than imply the move already happened.
   */
  it('asks for a restart once a move is scheduled', async () => {
    answers.set_db_path = { path: '/new/data.db', pendingRestart: true }
    const wrapper = await mountPage()

    await wrapper.find('[data-test="change-db"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('.path').text()).toBe('/new/data.db')
    const notice = wrapper.find('[data-test="pending-restart"]')
    expect(notice.exists()).toBe(true)
    expect(notice.text()).toContain('/new/data.db')
    expect(notice.text()).toContain('next restart')
    expect(wrapper.find('.error').exists()).toBe(false)
  })

  it('reports a refusal (e.g. a target that already holds a database) as an error, not a restart notice', async () => {
    answers.set_db_path = () => {
      throw new Error('A database file already exists in that folder.')
    }
    const wrapper = await mountPage()

    await wrapper.find('[data-test="change-db"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('.error').text()).toContain('already exists')
    expect(wrapper.find('[data-test="pending-restart"]').exists()).toBe(false)
  })

  it('does nothing when the folder picker is cancelled', async () => {
    dialogFolder = null
    const wrapper = await mountPage()

    await wrapper.find('[data-test="change-db"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('.path').text()).toBe('/old/data.db')
    expect(wrapper.find('[data-test="pending-restart"]').exists()).toBe(false)
  })

  it('shows no change-folder button and no path outside the desktop shell', async () => {
    tauri = false
    const wrapper = await mountPage()
    expect(wrapper.find('[data-test="change-db"]').exists()).toBe(false)
    expect(wrapper.find('.path').exists()).toBe(false)
  })

  it('lists the sections under it on the web, where its own setting does not exist', async () => {
    tauri = false
    setActivePinia(createPinia())
    const DataSettings = (await import('./data.vue')).default
    const wrapper = mount(DataSettings, { global: { stubs: { RouterLink: RouterLinkStub } } })
    await flushPromises()
    expect(wrapper.find('[data-setting="data-location"]').exists()).toBe(false)
    const links = wrapper.findAllComponents(RouterLinkStub).map((l) => l.props('to'))
    expect(links).toEqual(['/settings/import', '/settings/danger'])
  })
})
