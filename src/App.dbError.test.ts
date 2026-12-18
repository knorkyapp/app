import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import App from './App.vue'

const message = 'This database is at schema version 9, but this build understands version 1.'
const dbPath = 'C:\\Users\\someone\\AppData\\Roaming\\app\\data.db'
let reported: string | null = message
let ahead: { fileVersion: number; buildVersion: number } | null = null
/** The web app: no Tauri, so every backend call fails this way. */
let noBackend = false

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (noBackend) throw new TypeError("Cannot read properties of undefined (reading 'invoke')")
    if (cmd === 'db_error') return reported
    if (cmd === 'get_db_path') return dbPath
    if (cmd === 'db_schema_ahead') return ahead
    if (cmd === 'db_move_result') return null
    throw new Error(`unexpected command: ${cmd}`)
  }),
}))

const stub = { template: '<div />' }
const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/', component: stub }],
})

describe('App database error screen', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    reported = message
    ahead = null
    noBackend = false
  })

  it('shows the reason instead of the app when the database could not be opened', async () => {
    const wrapper = mount(App, { global: { plugins: [router] } })
    await flushPromises()

    expect(wrapper.text()).toContain('schema version 9')
    expect(wrapper.find('[data-test="app-shell"]').exists()).toBe(false)
  })

  it('shows where the file is, since Settings cannot be reached from here', async () => {
    const wrapper = mount(App, { global: { plugins: [router] } })
    await flushPromises()

    expect(wrapper.text()).toContain(dbPath)
    expect(wrapper.text()).not.toContain('Settings')
  })

  it('renders nothing until the backend has answered', () => {
    // Deliberately no flushPromises: on the first tick the answer is still in
    // flight. Mounting the shell here would run its children's onMounted hooks
    // — workspaces `ensureDefault` writes a row — against the throwaway
    // in-memory database the backend mounts when the real one is refused.
    const wrapper = mount(App, { global: { plugins: [router] } })

    expect(wrapper.find('[data-test="app-shell"]').exists()).toBe(false)
    expect(wrapper.find('.db-error').exists()).toBe(false)
  })

  it('shows the app as normal when there is no error', async () => {
    reported = null

    const wrapper = mount(App, { global: { plugins: [router] } })
    await flushPromises()

    expect(wrapper.find('[data-test="app-shell"]').exists()).toBe(true)
  })

  it('shows the app on the web, where there is no backend to ask, without logging an error', async () => {
    noBackend = true
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})

    const wrapper = mount(App, { global: { plugins: [router] } })
    await flushPromises()

    expect(wrapper.find('[data-test="app-shell"]').exists()).toBe(true)
    expect(logged).not.toHaveBeenCalledWith(
      'could not ask the backend whether the database opened',
      expect.anything(),
    )
    logged.mockRestore()
  })

  it('offers the ways out when a newer version wrote the file', async () => {
    ahead = { fileVersion: 19, buildVersion: 18 }

    const wrapper = mount(App, { global: { plugins: [router] } })
    await flushPromises()

    expect(wrapper.find('[data-test="newer-db"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('schema 19; this version knows 18')
    expect(wrapper.find('[data-test="newer-db-update"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="newer-db-set-aside"]').exists()).toBe(true)
  })

  it('shows the app and says so when a newer version allowed opening the file as it is', async () => {
    reported = null
    ahead = { fileVersion: 20, buildVersion: 19 }

    const wrapper = mount(App, { global: { plugins: [router] }, attachTo: document.body })
    await flushPromises()

    expect(wrapper.find('[data-test="app-shell"]').exists()).toBe(true)
    expect(document.body.textContent).toContain('A newer version of')
    wrapper.unmount()
  })
})
