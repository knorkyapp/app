import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest'
import { flushPromises, RouterLinkStub, enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSyncStore, type SyncStatusView } from '@/stores/sync'
import { settingKey } from '@/config/app'
import { __setSyncBackend } from '@/platform'
import { createDesktopSyncBackend } from '@/platform/desktopSyncBackend'
import { mountAttached } from '@/components/ui/dialogTesting'
import { setSwitch } from '@/components/ui/switchTesting'

// These tests drive the stores against the desktop's Rust commands (`invoke`
// is mocked below), so they use the desktop's sync backend rather than the
// signed-out stand-in every test starts with.
beforeEach(() => __setSyncBackend(createDesktopSyncBackend()))

let answers: Record<string, unknown | (() => unknown)> = {}
let calls: Array<{ cmd: string; args?: Record<string, unknown> }> = []

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
    calls.push({ cmd, args })
    const answer = answers[cmd]
    if (typeof answer === 'function') return (answer as () => unknown)()
    if (answer === undefined) throw new Error(`unexpected command: ${cmd}`)
    return answer
  }),
}))

let tauri = true
vi.mock('@/storage', () => ({ isTauri: () => tauri }))

const opened: string[] = []
vi.mock('@/utils/openExternal', () => ({
  openExternal: vi.fn(async (url: string) => void opened.push(url)),
}))

const HOSTED = {
  loginUrl: 'https://auth.example.com',
  clientId: 'hosted-app',
  apiUrl: 'https://api.example.com',
}
let hosted: typeof HOSTED | null = HOSTED
let mcpClientId = ''
let mcpDeviceClientId = ''
// Only the build-time lookup is faked; `resourceFor` is pure and keeps its
// real behaviour.
vi.mock('@/config/hosted', async (original) => ({
  ...(await original<typeof import('@/config/hosted')>()),
  hostedConfig: () => hosted,
  mcpClientId: () => mcpClientId,
  mcpDeviceClientId: () => mcpDeviceClientId,
}))

const stored: Record<string, unknown> = {}
vi.mock('@/utils/settingsPersistence', () => ({
  settingsPersistence: {
    get: vi.fn(async (key: string) => stored[key] ?? null),
    set: vi.fn(async (key: string, value: unknown) => {
      stored[key] = value
    }),
  },
}))

const SIGNED_IN = {
  endpoint: 'https://auth.example.com',
  subject: 'user-1',
  email: 'a@example.com',
  name: 'A',
}

function selfHosted() {
  stored[settingKey('sync.mode')] = 'self'
  stored[settingKey('sync.loginUrl')] = 'http://localhost:3001'
  stored[settingKey('sync.clientId')] = 'native-app'
  stored[settingKey('sync.apiUrl')] = 'http://localhost:8080'
}

/**
 * `withoutRejections` stubs the rejections list, for the sign-in tests: it
 * mounts the moment sign-in succeeds and loads (one lazy
 * `@tauri-apps/api/core` import) while the first-run flow starts another.
 * Under vitest two concurrent dynamic imports of a mocked module can hand
 * the second one the real module, which then never answers.
 */
async function mountPage({
  withoutRejections = false,
  page = 'account' as 'account' | 'sync' | 'mcp' | 'ai-chat' | 'api',
} = {}) {
  setActivePinia(createPinia())
  const pages = {
    account: () => import('./account.vue'),
    sync: () => import('./sync.vue'),
    mcp: () => import('./mcp.vue'),
    'ai-chat': () => import('./ai-chat.vue'),
    api: () => import('./api.vue'),
  }
  const AccountSettings = (await pages[page]()).default
  // No router is installed for a settings page mounted on its own, and an
  // unresolved RouterLink warns on every mount.
  const wrapper = mountAttached(AccountSettings, {
    global: {
      stubs: {
        RouterLink: RouterLinkStub,
        ...(withoutRejections ? { SyncRejections: true } : {}),
      },
    },
  })
  await flushPromises()
  return wrapper
}

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

describe('Settings › Account', () => {
  beforeEach(() => {
    // A device that already syncs, with nothing refused: sign-in connects.
    answers = {
      auth_status: null,
      sync_prepare: { alreadyEnabled: true, localRows: 0, serverHasData: false },
      sync_enable: null,
      sync_disable: null,
      sync_reset: null,
      sync_rejections: [],
      sync_mcp_resource: null,
    }
    calls = []
    tauri = true
    hosted = HOSTED
    mcpClientId = ''
    mcpDeviceClientId = ''
    for (const key of Object.keys(stored)) delete stored[key]
  })

  /**
   * Somebody who just installed the app sees one button and no fields. The
   * server addresses are for the handful of people running their own backend.
   */
  it('shows one working sign-in button and no server fields by default', async () => {
    const wrapper = await mountPage()

    const signIn = wrapper.find('[data-test="sync-sign-in"]')
    expect(signIn.exists()).toBe(true)
    expect(signIn.attributes('disabled')).toBeUndefined()
    expect(wrapper.find('[data-test="sync-login-url"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="sync-client-id"]').exists()).toBe(false)
  })

  /** And the fields are reachable, just not in the way. */
  it('keeps the server fields behind a collapsed disclosure', async () => {
    const wrapper = await mountPage()

    const advanced = wrapper.find('[data-test="sync-advanced"]')
    expect(advanced.exists()).toBe(true)
    expect(advanced.attributes('open')).toBeUndefined()
    expect(wrapper.find('[data-test="sync-mode"]').exists()).toBe(true)
  })

  it('reveals the three server fields once own-server mode is turned on', async () => {
    const wrapper = await mountPage()

    await setSwitch(wrapper.get('[data-test="sync-mode"]'), true)
    await flushPromises()

    for (const field of ['sync-login-url', 'sync-client-id', 'sync-api-url']) {
      expect(wrapper.find(`[data-test="${field}"]`).exists()).toBe(true)
    }
  })

  /**
   * The OAuth resource indicator is the data server's own address, so it is
   * derived rather than asked for, instead of being a second field that has
   * to match the first.
   */
  it('does not ask for the API resource separately', async () => {
    const wrapper = await mountPage()

    await setSwitch(wrapper.get('[data-test="sync-mode"]'), true)
    await flushPromises()

    expect(wrapper.find('[data-test="sync-resource"]').exists()).toBe(false)
  })

  /**
   * Closed for everybody, including an install that already self-hosts. The
   * section is somewhere to go when something needs changing, not something to
   * scroll past on every visit.
   */
  it('stays collapsed even for a self-hosted install, with the fields filled in behind it', async () => {
    selfHosted()
    const wrapper = await mountPage()

    expect(wrapper.find('[data-test="sync-advanced"]').attributes('open')).toBeUndefined()
    expect((wrapper.find('[data-test="sync-login-url"]').element as HTMLInputElement).value).toBe(
      'http://localhost:3001',
    )
    expect((wrapper.find('[data-test="sync-api-url"]').element as HTMLInputElement).value).toBe(
      'http://localhost:8080',
    )
  })

  /**
   * A self-hosted install that has not finished filling the fields in gets the
   * generic prompt, which points at the section below.
   */
  it('says what is missing when own-server mode is chosen but incomplete', async () => {
    stored[settingKey('sync.mode')] = 'self'
    const wrapper = await mountPage()

    expect(wrapper.find('[data-test="sync-sign-in"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-test="sync-hint"]').text()).toContain('server details')
  })

  /**
   * A build made before the hosted service exists must say so rather than
   * offer a button that points nowhere.
   */
  it('explains when the build has no service address, and offers no toggle', async () => {
    hosted = null
    const wrapper = await mountPage()

    expect(wrapper.find('[data-test="sync-mode"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="sync-sign-in"]').attributes('disabled')).toBeDefined()
  })

  /**
   * A disabled sign-in button whose reason sits inside a collapsed disclosure
   * looks like the app doing nothing when pressed, not like a control that is
   * off. The reason has to be visible without opening anything.
   */
  it('says why the button is off without anything having to be opened', async () => {
    hosted = null
    const wrapper = await mountPage()

    expect(wrapper.find('[data-test="sync-advanced"]').attributes('open')).toBeUndefined()
    const hint = wrapper.find('[data-test="sync-hint"]').text()
    expect(hint).not.toBe('')
    expect(hint).toContain('own server')
  })

  /** And a way out that does not require knowing the disclosure is there. */
  it('offers a shortcut that opens the disclosure', async () => {
    hosted = null
    const wrapper = await mountPage()

    const shortcut = wrapper.find('[data-test="sync-open-advanced"]')
    expect(shortcut.exists()).toBe(true)

    await shortcut.trigger('click')
    await flushPromises()

    expect((wrapper.find('[data-test="sync-advanced"]').element as HTMLDetailsElement).open).toBe(
      true,
    )
  })

  /** Once it can work, the shortcut is clutter and goes away. */
  it('drops the shortcut once sign-in is possible', async () => {
    const wrapper = await mountPage()

    expect(wrapper.find('[data-test="sync-sign-in"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('[data-test="sync-open-advanced"]').exists()).toBe(false)
  })

  it('names the server it will sign in against when that is not the built-in one', async () => {
    selfHosted()
    const wrapper = await mountPage()

    expect(wrapper.find('[data-test="sync-hint"]').text()).toContain('http://localhost:3001')
  })

  it('saves edited server details', async () => {
    const wrapper = await mountPage()
    await setSwitch(wrapper.get('[data-test="sync-mode"]'), true)
    await flushPromises()

    await wrapper.find('[data-test="sync-login-url"]').setValue('http://localhost:9999')
    await wrapper.find('[data-test="sync-client-id"]').setValue('other-app')
    await wrapper.find('[data-test="sync-api-url"]').setValue('http://localhost:8081')
    await wrapper.find('[data-test="sync-save"]').trigger('click')
    await flushPromises()

    expect(stored[settingKey('sync.loginUrl')]).toBe('http://localhost:9999')
    expect(stored[settingKey('sync.apiUrl')]).toBe('http://localhost:8081')
    expect(stored[settingKey('sync.mode')]).toBe('self')
  })

  it('shows who is signed in, and offers sign-out rather than sign-in', async () => {
    answers.auth_status = SIGNED_IN
    const wrapper = await mountPage()

    expect(wrapper.find('[data-test="account-status"]').text()).toContain('a@example.com')
    expect(wrapper.find('[data-test="sync-sign-out"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="sync-sign-in"]').exists()).toBe(false)
  })

  /**
   * Changing the server under a live session would leave a token from one
   * server paired with the address of another.
   */
  it('hides the server settings entirely while signed in', async () => {
    answers.auth_status = SIGNED_IN
    const wrapper = await mountPage()

    expect(wrapper.find('[data-test="sync-advanced"]').exists()).toBe(false)
  })

  /** The official service needs no address: it is the one everybody uses. */
  it('does not name the server of the official service', async () => {
    answers.auth_status = SIGNED_IN
    const wrapper = await mountPage()

    expect(wrapper.find('[data-test="sync-sign-out"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="sync-server"]').exists()).toBe(false)
  })

  it('says which own server the session belongs to', async () => {
    selfHosted()
    answers.auth_status = { ...SIGNED_IN, endpoint: 'http://localhost:3001' }
    const wrapper = await mountPage()

    expect(wrapper.find('[data-test="sync-server"]').text()).toContain('http://localhost:3001')
  })

  it('keeps sync and the AI assistant off the account page', async () => {
    answers.auth_status = SIGNED_IN
    answers.sync_mcp_resource = 'https://api.example.com/mcp'
    mcpClientId = 'mcp-app'
    const wrapper = await mountPage()

    expect(wrapper.find('[data-test="sync-status-line"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="ai-assistant"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="api-keys"]').exists()).toBe(false)
  })

  it.each(['sync', 'mcp', 'ai-chat', 'api'] as const)(
    'asks to sign in first on the %s page',
    async (page) => {
      const wrapper = await mountPage({ page })

      expect(wrapper.find('[data-test="sign-in-first"]').exists()).toBe(true)
      expect(wrapper.findComponent(RouterLinkStub).props('to')).toBe('/settings/account')
    },
  )

  it('shows how to connect an AI assistant when the server offers MCP', async () => {
    answers.auth_status = SIGNED_IN
    answers.sync_mcp_resource = 'https://api.example.com/mcp'
    mcpClientId = 'mcp-app'
    mcpDeviceClientId = 'mcp-device'
    const wrapper = await mountPage({ page: 'mcp' })

    const block = wrapper.find('[data-test="ai-assistant"]')
    expect(block.exists()).toBe(true)
    expect(block.findAll('code').map((c) => c.text())).toEqual([
      'https://api.example.com/mcp',
      'mcp-app',
      'https://api.example.com/mcp',
      'mcp-device',
    ])
    expect(wrapper.find('[data-test="api-keys"]').exists()).toBe(false)
  })

  it('keeps the AI assistant off the API keys page, and the keys off the MCP page', async () => {
    answers.auth_status = SIGNED_IN
    answers.sync_mcp_resource = 'https://api.example.com/mcp'
    mcpClientId = 'mcp-app'
    const keys = await mountPage({ page: 'api' })

    expect(keys.find('h2').text()).toBe('API keys')
    expect(keys.find('[data-test="api-keys"]').exists()).toBe(true)
    expect(keys.find('[data-test="ai-assistant"]').exists()).toBe(false)
    expect(calls.map((c) => c.cmd)).not.toContain('sync_mcp_resource')

    const ai = await mountPage({ page: 'mcp' })
    expect(ai.find('h2').text()).toBe('MCP')
    expect(ai.find('[data-test="api-keys"]').exists()).toBe(false)
  })

  it('shows no AI assistant block when the server has no MCP', async () => {
    answers.auth_status = SIGNED_IN
    mcpClientId = 'mcp-app'
    const wrapper = await mountPage({ page: 'mcp' })

    expect(calls.map((c) => c.cmd)).toContain('sync_mcp_resource')
    expect(wrapper.find('[data-test="ai-assistant"]').exists()).toBe(false)
  })

  it('does not ask for the MCP address while signed out', async () => {
    mcpClientId = 'mcp-app'
    const wrapper = await mountPage({ page: 'mcp' })

    expect(calls.map((c) => c.cmd)).not.toContain('sync_mcp_resource')
    expect(wrapper.find('[data-test="ai-assistant"]').exists()).toBe(false)
  })

  it("opens the login server's profile page, where the password is changed", async () => {
    answers.auth_status = SIGNED_IN
    opened.length = 0
    const wrapper = await mountPage()

    await wrapper.find('[data-test="account-profile"]').trigger('click')

    expect(opened).toEqual(['https://auth.example.com/account'])
    // the app checks the account itself; the plan row has its own "check again"
    expect(wrapper.find('[data-test="sync-check"]').exists()).toBe(false)
  })

  it('offers creating an account, which opens the login server on its registration page', async () => {
    answers.auth_sign_in = SIGNED_IN
    calls = []
    const wrapper = await mountPage()

    const register = wrapper.find('[data-test="sync-register"]')
    expect(register.text()).toBe('Create an account')
    await register.trigger('click')
    await flushPromises()

    expect(calls.find((c) => c.cmd === 'auth_sign_in')?.args?.screen).toBe('register')
    expect(wrapper.find('[data-test="account-status"]').text()).toContain('a@example.com')
  })

  it('signs in on the sign-in page', async () => {
    answers.auth_sign_in = SIGNED_IN
    calls = []
    const wrapper = await mountPage()

    expect(wrapper.find('[data-test="sync-sign-in"]').text()).toBe('Sign in')
    await wrapper.find('[data-test="sync-sign-in"]').trigger('click')
    await flushPromises()

    expect(calls.find((c) => c.cmd === 'auth_sign_in')?.args?.screen).toBe('sign-in')
  })

  it('signs in and then shows the account', async () => {
    answers.auth_sign_in = SIGNED_IN
    const wrapper = await mountPage()

    await wrapper.find('[data-test="sync-sign-in"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="account-status"]').text()).toContain('a@example.com')
  })

  it('shows what went wrong, and lets it be dismissed', async () => {
    answers.auth_sign_in = () => {
      throw new Error('the sign-in was not completed in time')
    }
    const wrapper = await mountPage()

    await wrapper.find('[data-test="sync-sign-in"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="account-error"]').text()).toContain('not completed in time')

    await wrapper.find('[data-test="account-error"] button').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="account-error"]').exists()).toBe(false)
  })

  it('signs out', async () => {
    answers.auth_status = SIGNED_IN
    answers.auth_sign_out = null
    const wrapper = await mountPage()

    await wrapper.find('[data-test="sync-sign-out"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="account-status"]').text()).toContain('Not signed in')
  })

  it('warns loudly when a different account signs in, and the warning can be acknowledged', async () => {
    stored[settingKey('sync.lastSubject')] = 'user-1'
    answers.auth_sign_in = { ...SIGNED_IN, subject: 'user-2' }
    const wrapper = await mountPage()

    await wrapper.find('[data-test="sync-sign-in"]').trigger('click')
    await flushPromises()

    const warning = wrapper.find('[data-test="account-switched"]')
    expect(warning.exists()).toBe(true)
    // It has to name the account whose data is sitting here, or the reader
    // cannot tell whether it matters.
    expect(warning.text()).toContain('user-1')
    expect(wrapper.find('[data-test="account-switched-delete"]').exists()).toBe(true)

    await wrapper.find('[data-test="account-switched-ack"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="account-switched"]').exists()).toBe(false)
  })

  it('does not warn when the same account signs in again', async () => {
    stored[settingKey('sync.lastSubject')] = 'user-1'
    answers.auth_sign_in = SIGNED_IN
    const wrapper = await mountPage()

    await wrapper.find('[data-test="sync-sign-in"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="account-switched"]').exists()).toBe(false)
  })

  it('offers signing in on the web too', async () => {
    tauri = false
    const wrapper = await mountPage()

    expect(wrapper.find('[data-test="sync-sign-in"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="sync-advanced"]').exists()).toBe(true)
  })

  /** The web app wipes the browser's copy on sign-out; the desktop keeps it. */
  it.each([
    [true, 'settings.accountSignOutDesc'],
    [false, 'settings.accountSignOutDescWeb'],
  ])('describes what sign-out keeps (desktop: %s)', async (desktop, key) => {
    tauri = desktop
    answers.auth_status = SIGNED_IN
    const wrapper = await mountPage()

    expect(wrapper.find('[data-test="sync-sign-out"]').exists()).toBe(true)
    expect(wrapper.text()).toContain(wrapper.vm.$t(key))
  })

  describe('sync', () => {
    const ONLINE: SyncStatusView = {
      state: 'online',
      uploading: false,
      downloading: false,
      lastSyncedAt: null,
      pending: 0,
      rejections: 0,
      message: null,
    }

    function cmds() {
      return calls.map((c) => c.cmd)
    }

    it('asks what to do with this device’s data when both sides have some', async () => {
      answers.auth_sign_in = SIGNED_IN
      answers.sync_prepare = { alreadyEnabled: false, localRows: 4, serverHasData: true }
      const wrapper = await mountPage({ withoutRejections: true })

      await wrapper.find('[data-test="sync-sign-in"]').trigger('click')
      // Sign-in, then prepare: more round trips than one flush.
      await vi.waitFor(() =>
        expect(wrapper.find('[data-test="firstrun-dialog"]').exists()).toBe(true),
      )
      expect(cmds()).not.toContain('sync_enable')

      await wrapper.find('[data-test="firstrun-upload"]').trigger('click')
      await flushPromises()

      expect(calls.find((c) => c.cmd === 'sync_enable')?.args).toEqual({ choice: 'upload' })
      expect(wrapper.find('[data-test="firstrun-dialog"]').exists()).toBe(false)
    })

    it('after an account switch, offers only discard (confirmed twice) or cancel', async () => {
      stored[settingKey('sync.lastSubject')] = 'user-1'
      answers.auth_sign_in = { ...SIGNED_IN, subject: 'user-2' }
      answers.sync_prepare = { alreadyEnabled: false, localRows: 4, serverHasData: true }
      const wrapper = await mountPage({ withoutRejections: true })

      await wrapper.find('[data-test="sync-sign-in"]').trigger('click')
      await vi.waitFor(() =>
        expect(wrapper.find('[data-test="firstrun-dialog"]').exists()).toBe(true),
      )

      expect(wrapper.find('[data-test="firstrun-upload"]').exists()).toBe(false)
      expect(wrapper.find('[data-test="firstrun-dialog"]').text()).toContain('user-1')

      await wrapper.find('[data-test="firstrun-discard"]').trigger('click')
      await flushPromises()
      expect(cmds()).not.toContain('sync_enable')

      const reload = vi.fn()
      const original = window.location
      Object.defineProperty(window, 'location', { configurable: true, value: { reload } })
      try {
        await wrapper.find('[data-test="firstrun-confirm"]').trigger('click')
        await flushPromises()
      } finally {
        Object.defineProperty(window, 'location', { configurable: true, value: original })
      }
      expect(calls.find((c) => c.cmd === 'sync_enable')?.args).toEqual({ choice: 'discard' })
      // Every store starts again from the emptied database.
      expect(reload).toHaveBeenCalledOnce()
    })

    it('offers to turn sync on when it is off, e.g. after cancelling the question', async () => {
      answers.auth_status = SIGNED_IN
      const wrapper = await mountPage({ page: 'sync' })
      useSyncStore().status = { ...ONLINE, state: 'off' }
      await flushPromises()

      expect(wrapper.find('[data-test="sync-status-line"]').text()).toContain(
        'Sync is off on this device',
      )
      await wrapper.find('[data-test="sync-turn-on"]').trigger('click')
      await flushPromises()

      expect(cmds()).toContain('sync_prepare')
      expect(calls.find((c) => c.cmd === 'sync_enable')?.args).toEqual({ choice: 'connect' })
    })

    it('shows the status line while syncing', async () => {
      answers.auth_status = SIGNED_IN
      const wrapper = await mountPage({ page: 'sync' })
      useSyncStore().status = { ...ONLINE, state: 'offline' }
      await flushPromises()

      expect(wrapper.find('[data-test="sync-status-line"]').text()).toContain(
        'Offline — changes are kept',
      )
      expect(wrapper.find('[data-test="sync-turn-on"]').exists()).toBe(false)
    })

    it('explains a status that needs a resync instead of showing its code', async () => {
      answers.auth_status = SIGNED_IN
      const wrapper = await mountPage({ page: 'sync' })
      useSyncStore().status = {
        ...ONLINE,
        state: 'stuck',
        message: "RESYNC_NEEDED: the rebuilt database could not forget the server's state",
      }
      await flushPromises()

      const line = wrapper.find('[data-test="sync-status-line"]').text()
      expect(line).toContain('has to download everything from the server again')
      expect(line).not.toContain('RESYNC_NEEDED')
    })

    it('opens the sign-out guard when changes are waiting, and can sign out anyway', async () => {
      answers.auth_status = SIGNED_IN
      answers.auth_sign_out = null
      answers.sync_disable = () => {
        if (calls.filter((c) => c.cmd === 'sync_disable').length === 1) throw 'PENDING:2'
        return null
      }
      const wrapper = await mountPage()
      useSyncStore().status = { ...ONLINE, pending: 2 }

      await wrapper.find('[data-test="sync-sign-out"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-test="pending-dialog"]').exists()).toBe(true)
      expect(wrapper.find('[data-test="account-status"]').text()).toContain('a@example.com')
      expect(cmds()).not.toContain('auth_sign_out')

      await wrapper.find('[data-test="pending-force"]').trigger('click')
      await flushPromises()

      expect(calls.filter((c) => c.cmd === 'sync_disable').map((c) => c.args)).toEqual([
        { force: false },
        { force: true },
      ])
      expect(wrapper.find('[data-test="pending-dialog"]').exists()).toBe(false)
      expect(wrapper.find('[data-test="account-status"]').text()).toContain('Not signed in')
    })

    it('upload first signs out once the queue is empty', async () => {
      answers.auth_status = SIGNED_IN
      answers.auth_sign_out = null
      answers.sync_disable = () => {
        if (calls.filter((c) => c.cmd === 'sync_disable').length === 1) throw 'PENDING:2'
        return null
      }
      const wrapper = await mountPage()
      const sync = useSyncStore()
      sync.status = { ...ONLINE, uploading: true, pending: 2 }

      await wrapper.find('[data-test="sync-sign-out"]').trigger('click')
      await flushPromises()
      await wrapper.find('[data-test="pending-upload-first"]').trigger('click')
      expect(wrapper.find('[data-test="pending-proceed"]').attributes('disabled')).toBeDefined()

      sync.status = { ...ONLINE, pending: 0 }
      await flushPromises()
      await wrapper.find('[data-test="pending-proceed"]').trigger('click')
      await flushPromises()

      expect(calls.filter((c) => c.cmd === 'sync_disable').map((c) => c.args)).toEqual([
        { force: false },
        { force: false },
      ])
      expect(wrapper.find('[data-test="account-status"]').text()).toContain('Not signed in')
    })

    /**
     * The flow is the sync store's, shared with the status bar, which is
     * where the pending question shows (see SyncIndicator.test.ts).
     */
    it('resyncs from the server through the shared flow', async () => {
      answers.auth_status = SIGNED_IN
      answers.sync_reset = () => {
        throw 'PENDING:1'
      }
      const wrapper = await mountPage({ page: 'sync' })
      const sync = useSyncStore()
      sync.status = { ...ONLINE, state: 'stuck', pending: 1 }
      await flushPromises()

      await wrapper.find('[data-test="sync-resync"]').trigger('click')
      await flushPromises()

      expect(calls.filter((c) => c.cmd === 'sync_reset').map((c) => c.args)).toEqual([
        { force: false },
      ])
      expect(sync.resyncPending).toBe(1)
      // One dialog in the app, not a second one here.
      expect(wrapper.find('[data-test="pending-dialog"]').exists()).toBe(false)
    })

    it('shows why a resync failed', async () => {
      answers.auth_status = SIGNED_IN
      answers.sync_reset = () => {
        throw 'sync is not on'
      }
      const wrapper = await mountPage({ page: 'sync' })
      useSyncStore().status = { ...ONLINE, state: 'stuck' }
      await flushPromises()

      await wrapper.find('[data-test="sync-resync"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-test="sync-resync-error"]').text()).toBe('sync is not on')
    })

    it('offers no resync while sync is off', async () => {
      answers.auth_status = SIGNED_IN
      const wrapper = await mountPage({ page: 'sync' })
      useSyncStore().status = { ...ONLINE, state: 'off' }
      await flushPromises()

      expect(wrapper.find('[data-test="sync-resync"]').exists()).toBe(false)
      expect(wrapper.find('[data-test="sync-turn-on"]').exists()).toBe(true)
    })

    it('lists the changes the server refused', async () => {
      answers.auth_status = SIGNED_IN
      answers.sync_rejections = [
        {
          id: 1,
          tableName: 'invoice_exports',
          rowId: 'x9',
          op: 'PUT',
          data: null,
          localRow: null,
          code: 403,
          reason: 'not yours',
          rejectedAt: '2026-09-28T12:00:00.000Z',
          dismissedAt: null,
        },
      ]
      const wrapper = await mountPage({ page: 'sync' })

      expect(wrapper.find('[data-test="rejection-text"]').text()).toContain(
        'A row in invoice_exports (x9)',
      )
    })

    it('shows no sync controls when signed out', async () => {
      const wrapper = await mountPage({ page: 'sync' })

      expect(wrapper.find('[data-test="sync-status-line"]').exists()).toBe(false)
      expect(wrapper.find('[data-test="sync-resync"]').exists()).toBe(false)
      expect(cmds()).not.toContain('sync_rejections')
    })
  })
})
