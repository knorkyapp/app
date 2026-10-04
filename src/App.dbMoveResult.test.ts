import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import { useToastsStore } from '@/stores/toasts'
import App from './App.vue'

// Same stand-in App.test.ts uses: the real watcher listens for a Rust event
// and is a no-op under jsdom.
vi.mock('@/composables/useIdleWatcher', () => ({
  useIdleWatcher: () => {},
}))

// A separate mock module registry from App.test.ts (each test file gets its
// own), so mocking `invoke` fully here — rather than letting it fail under
// jsdom and rely on every call site's own `.catch` — cannot affect that
// file's tests.
let answers: Record<string, unknown> = {}
vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string) => {
    if (!(cmd in answers)) throw new Error(`unexpected command: ${cmd}`)
    return answers[cmd]
  }),
}))

// These checks run only in the desktop shell.
vi.mock('@/storage', async (original) => ({
  ...(await original<typeof import('@/storage')>()),
  isTauri: () => true,
}))

const stub = { template: '<div />' }
const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/', component: stub }],
})

async function mountApp() {
  const pinia = createPinia()
  setActivePinia(pinia)
  __setRepository(createMemoryAdapter())
  await router.push('/')
  await router.isReady()
  const wrapper = mount(App, { global: { plugins: [pinia, router] } })
  await flushPromises()
  return wrapper
}

describe('App: database move result at launch', () => {
  beforeEach(() => {
    answers = { db_error: null, db_move_result: null }
  })

  it('shows nothing when there is no move to report', async () => {
    const wrapper = await mountApp()
    expect(useToastsStore().items).toHaveLength(0)
    expect(wrapper.find('.db-error').exists()).toBe(false)
  })

  /**
   * The database opened fine at its old location — only the move did not
   * happen — so this is a dismissible toast, not a blocking screen, and it
   * is rendered through `settings.dbMoveFailed` with the path interpolated,
   * never a raw backend string.
   */
  it('shows a toast naming the path once, when the database itself opened fine', async () => {
    answers.db_move_result = { path: '/new/data.db', stuck: false }
    const wrapper = await mountApp()

    expect(wrapper.find('.db-error').exists()).toBe(false)
    const toasts = useToastsStore().items
    expect(toasts).toHaveLength(1)
    expect(toasts[0].message).toContain('/new/data.db')
    expect(toasts[0].message).not.toContain('please restart')
  })

  /**
   * The refusal screen replaces the shell entirely, so `ToastHost` never
   * mounts while it is showing — a toast pushed to the store here would sit
   * unmounted forever. The move-failure fact has to appear on the screen
   * that is actually rendered.
   */
  it('shows the move-failure notice on the refusal screen instead of a toast when the database also refuses to open', async () => {
    answers.db_error = 'This database was built from a newer edition of the schema.'
    answers.get_db_path = '/old/data.db'
    answers.db_move_result = { path: '/new/data.db', stuck: false }
    const wrapper = await mountApp()

    expect(wrapper.find('.db-error').exists()).toBe(true)
    expect(wrapper.text()).toContain('/new/data.db')
    expect(useToastsStore().items).toHaveLength(0)
  })

  /**
   * The double failure: the move landed at the target, refused to open
   * there, and could not be moved back. The backend follows the data
   * (`data.dbPath = target`) and reports `stuck: true`, which must render
   * `settings.dbMoveStuck`: the plain "still at its previous location"
   * sentence would be false here.
   */
  it('renders the distinct moved-but-stuck sentence, not the plain failure one, when stuck is true', async () => {
    answers.db_move_result = { path: '/new/data.db', stuck: true }
    await mountApp()

    const toasts = useToastsStore().items
    expect(toasts).toHaveLength(1)
    expect(toasts[0].message).toContain('/new/data.db')
    expect(toasts[0].message).not.toContain('still at its previous location')
    expect(toasts[0].message).toContain('now uses it')
  })

  it('shows the moved-but-stuck notice on the refusal screen too, when the database also refuses to open there', async () => {
    answers.db_error = 'the file is not a database'
    answers.get_db_path = '/new/data.db'
    answers.db_move_result = { path: '/new/data.db', stuck: true }
    const wrapper = await mountApp()

    expect(wrapper.find('.db-error').exists()).toBe(true)
    expect(wrapper.text()).toContain('now uses it')
    expect(useToastsStore().items).toHaveLength(0)
  })
})
