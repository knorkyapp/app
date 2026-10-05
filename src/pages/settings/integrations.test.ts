import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

// keyed by account: the page holds one credential per provider, and a single
// shared slot would let a test pass while the blocks wrote over each other
const secrets = { store: {} as Record<string, string | null> }
// Stands in for the OS credential store, but keeps the real announcement: the
// repository picker below the token field only learns a token was saved because
// the write says so, and a mock that stayed quiet would hide that wiring.
vi.mock('@/integrations/secrets', async () => {
  const { integrationsChanged } = await import('@/integrations/revision')
  return {
    getSecret: vi.fn(async (account: string) => secrets.store[account] ?? null),
    setSecret: vi.fn(async (account: string, v: string) => {
      secrets.store[account] = v
      integrationsChanged()
    }),
    deleteSecret: vi.fn(async (account: string) => {
      secrets.store[account] = null
      integrationsChanged()
    }),
    SecretUnavailableError: class extends Error {},
  }
})

// Only verifyToken is stubbed. The account names and token URLs stay real, so
// the assertions about them below are about what the app actually ships.
const verify = vi.fn()
vi.mock('@/integrations/issues/linearProvider', async (actual) => ({
  ...(await actual<object>()),
  verifyToken: (token: string) => verify(token),
}))

// The desktop page: tokens in the OS keychain (mocked above). The browser's
// Linear card, which stores through the server, is covered further down.
const linear = { onServer: false }
vi.mock('@/integrations/issues/linearAccess', async (actual) => ({
  ...(await actual<object>()),
  linearKeyOnServer: () => linear.onServer,
}))

// The browser's Linear key, held by the server: a fake of the server's side.
const server = { key: null as string | null, accepts: 'lin_api_good' }
vi.mock('@/integrations/issues/webLinearAccess', async () => {
  const { integrationsChanged } = await import('@/integrations/revision')
  const viewer = { data: { viewer: { id: 'u', name: 'Ada' } } }
  return {
    webLinearAccess: () => ({
      hasKey: async () => server.key !== null,
      send: async () => ({
        status: 200,
        ok: true,
        headers: { get: () => null },
        json: async () => viewer,
      }),
      saveKey: async (key: string) => {
        if (key !== server.accepts) return { ok: false, message: 'Linear rejected the key' }
        server.key = key
        integrationsChanged()
        return { ok: true, name: 'Ada' }
      },
      deleteKey: async () => {
        server.key = null
        integrationsChanged()
      },
    }),
  }
})

const openExternal = vi.fn()
vi.mock('@/utils/openExternal', () => ({ openExternal: (url: string) => openExternal(url) }))

const verifyGh = vi.fn()
// listRepos is stubbed as well: the repository picker fetches on mount as soon
// as a token exists, and this file is about the page, not about that list.
// GithubRepos.test.ts covers it in full.
const listRepos = vi.fn(async () => [])
vi.mock('@/integrations/issues/githubProvider', async (actual) => ({
  ...(await actual<object>()),
  verifyToken: (token: string) => verifyGh(token),
  listRepos: () => listRepos(),
}))

import Integrations from './integrations.vue'
import { getSecret, setSecret, deleteSecret, SecretUnavailableError } from '@/integrations/secrets'
import { useSettingsStore } from '@/stores/settings'
import { saveRepos } from '@/integrations/issues/githubRepos'
import { APP_NAME, settingKey } from '@/config/app'

const statusOf = (wrapper: ReturnType<typeof mount>, provider: string) =>
  wrapper.find(`[data-source="${provider}"] [data-test="provider-status"]`)

describe('Integrations settings', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    secrets.store = {}
    linear.onServer = false
    server.key = null
    localStorage.clear()
    verify.mockReset()
    verifyGh.mockReset()
    openExternal.mockReset()
    vi.mocked(getSecret).mockClear()
    vi.mocked(setSecret).mockClear()
    vi.mocked(deleteSecret).mockClear()
  })

  it('stores the token only after Linear accepts it', async () => {
    verify.mockResolvedValue({ ok: true, name: 'Dana' })
    const wrapper = mount(Integrations)
    await flushPromises()

    await wrapper.find('[data-test="linear-token"]').setValue('lin_api_good')
    await wrapper.find('[data-test="linear-save"]').trigger('click')
    await flushPromises()

    expect(secrets.store.linear).toBe('lin_api_good')
    expect(wrapper.find('[data-test="linear-ok"]').exists()).toBe(true)
  })

  it('does not store a token Linear rejects', async () => {
    verify.mockResolvedValue({ ok: false, message: 'Authentication failed' })
    const wrapper = mount(Integrations)
    await flushPromises()

    await wrapper.find('[data-test="linear-token"]').setValue('lin_api_bad')
    await wrapper.find('[data-test="linear-save"]').trigger('click')
    await flushPromises()

    expect(secrets.store.linear ?? null).toBeNull()
    expect(wrapper.find('[data-test="linear-error"]').text()).toContain('Authentication failed')
    // a rejected token is a "try a different token" situation, not a
    // "this machine can never store anything" situation
    expect(wrapper.find('[data-test="linear-unavailable"]').exists()).toBe(false)
  })

  // A stored token is not editable in place: a field pre-filled with a
  // placeholder invites typing that would silently do nothing, and the way to a
  // different token is to take the old one out first.
  describe('once a token is stored', () => {
    it('states that one is stored instead of offering the field again', async () => {
      secrets.store.linear = 'lin_api_old'
      const wrapper = mount(Integrations)
      await flushPromises()

      expect(wrapper.find('[data-test="linear-token"]').exists()).toBe(false)
      expect(wrapper.find('[data-test="linear-stored"]').exists()).toBe(true)
    })

    // they are a pair, sized as one: the grid row they share gives both the
    // width of the wider label, whatever the locale makes that
    it('puts both buttons in one row of their own', async () => {
      secrets.store.linear = 'lin_api_old'
      const wrapper = mount(Integrations)
      await flushPromises()

      const actions = wrapper.find('[data-test="linear-actions"]')
      expect(actions.findAll('button').map((b) => b.attributes('data-test'))).toEqual([
        'linear-save',
        'linear-remove',
      ])
    })

    // there is nothing left to save: the credential is already there
    it('offers to test the integration rather than save it', async () => {
      secrets.store.linear = 'lin_api_old'
      const wrapper = mount(Integrations)
      await flushPromises()

      const action = wrapper.find('[data-test="linear-save"]')
      expect(action.text()).toBe('Test integration')
      // and it is usable without anything typed, since nothing is typed
      expect(action.attributes('disabled')).toBeUndefined()
    })

    it('tests the stored credential, not an empty field', async () => {
      secrets.store.linear = 'lin_api_old'
      verify.mockResolvedValue({ ok: true, name: 'Dana' })
      const wrapper = mount(Integrations)
      await flushPromises()

      await wrapper.find('[data-test="linear-save"]').trigger('click')
      await flushPromises()

      expect(verify).toHaveBeenCalledWith('lin_api_old')
      expect(wrapper.find('[data-test="linear-ok"]').text()).toContain('Dana')
      // testing stores nothing: what was there is what is still there
      expect(secrets.store.linear).toBe('lin_api_old')
      expect(vi.mocked(setSecret)).not.toHaveBeenCalled()
    })

    it('reports a stored token the provider now rejects', async () => {
      secrets.store.linear = 'lin_api_stale'
      verify.mockResolvedValue({ ok: false, message: 'Authentication failed' })
      const wrapper = mount(Integrations)
      await flushPromises()

      await wrapper.find('[data-test="linear-save"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-test="linear-error"]').text()).toContain('Authentication failed')
      // still stored: a failed test is a diagnosis, not a reason to throw the
      // credential away behind the user's back
      expect(secrets.store.linear).toBe('lin_api_stale')
    })

    it('offers the field again once the token is removed', async () => {
      secrets.store.linear = 'lin_api_old'
      const wrapper = mount(Integrations)
      await flushPromises()

      await wrapper.find('[data-test="linear-remove"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-test="linear-token"]').exists()).toBe(true)
      expect(wrapper.find('[data-test="linear-save"]').text()).toBe('Test and save')
      expect(wrapper.find('[data-test="linear-stored"]').exists()).toBe(false)
    })

    // removed from the OS store by something else: offering to test a
    // credential that is not there would fail for a reason no one could act on
    it('falls back to the entry field when the credential has gone missing', async () => {
      secrets.store.linear = 'lin_api_old'
      const wrapper = mount(Integrations)
      await flushPromises()

      secrets.store.linear = null
      await wrapper.find('[data-test="linear-save"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-test="linear-token"]').exists()).toBe(true)
      expect(verify).not.toHaveBeenCalled()
    })
  })

  it('removes a stored token', async () => {
    secrets.store.linear = 'lin_api_old'
    const wrapper = mount(Integrations)
    await flushPromises()

    await wrapper.find('[data-test="linear-remove"]').trigger('click')
    await flushPromises()

    expect(secrets.store.linear ?? null).toBeNull()
  })

  it('shows the unavailable message instead of crashing when opening the page with no credential store', async () => {
    vi.mocked(getSecret).mockRejectedValueOnce(new SecretUnavailableError('no store'))
    const wrapper = mount(Integrations)
    await flushPromises()

    expect(wrapper.find('[data-test="linear-unavailable"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="linear-error"]').exists()).toBe(false)
    // the page must stay usable rather than being left in a broken state
    expect(wrapper.find('[data-test="linear-token"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="linear-save"]').exists()).toBe(true)
  })

  it('shows the unavailable message rather than throwing when removal fails because the store is unavailable', async () => {
    secrets.store.linear = 'lin_api_old'
    vi.mocked(deleteSecret).mockRejectedValueOnce(new SecretUnavailableError('no store'))
    const wrapper = mount(Integrations)
    await flushPromises()

    await wrapper.find('[data-test="linear-remove"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="linear-unavailable"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="linear-error"]').exists()).toBe(false)
  })

  it('renders a rejected token and an unavailable credential store as distinct elements', async () => {
    verify.mockResolvedValue({ ok: false, message: 'Authentication failed' })
    const rejected = mount(Integrations)
    await flushPromises()
    await rejected.find('[data-test="linear-token"]').setValue('lin_api_bad')
    await rejected.find('[data-test="linear-save"]').trigger('click')
    await flushPromises()
    expect(rejected.find('[data-test="linear-error"]').exists()).toBe(true)
    expect(rejected.find('[data-test="linear-unavailable"]').exists()).toBe(false)

    verify.mockResolvedValue({ ok: true, name: 'Dana' })
    vi.mocked(setSecret).mockRejectedValueOnce(new SecretUnavailableError('no store'))
    const unavailable = mount(Integrations)
    await flushPromises()
    await unavailable.find('[data-test="linear-token"]').setValue('lin_api_good')
    await unavailable.find('[data-test="linear-save"]').trigger('click')
    await flushPromises()
    expect(unavailable.find('[data-test="linear-unavailable"]').exists()).toBe(true)
    expect(unavailable.find('[data-test="linear-error"]').exists()).toBe(false)
    // an accepted token that fails to store must never be treated as stored
    expect(secrets.store.linear ?? null).toBeNull()
  })

  // Two providers in a flat column read as one long form. The card and its
  // header are what say which fields belong to which service, and whether that
  // service actually works, the one thing worth knowing without reading on.
  describe('the provider cards', () => {
    it('gives each provider its own card', async () => {
      const wrapper = mount(Integrations)
      await flushPromises()
      expect(wrapper.findAll('[data-test="provider-card"]')).toHaveLength(3)
    })

    it('says which providers are connected, before any field is read', async () => {
      secrets.store.linear = 'lin_api_old'
      const wrapper = mount(Integrations)
      await flushPromises()

      expect(statusOf(wrapper, 'linear').text()).toBe('Connected')
      expect(statusOf(wrapper, 'github').text()).toBe('Not connected')
    })

    // The state the panel complains about, said here in the same terms rather
    // than left to be discovered by the search coming back empty.
    it('distinguishes a GitHub token with no repositories from no token at all', async () => {
      secrets.store.github = 'ghp_old'
      const wrapper = mount(Integrations)
      await flushPromises()

      expect(statusOf(wrapper, 'github').text()).toBe('No repositories')

      await saveRepos(['acme/web'])
      await flushPromises()

      expect(statusOf(wrapper, 'github').text()).toBe('Connected')
    })

    // colour alone would leave the state unreadable to anyone who cannot tell
    // the tints apart
    it('carries the state in words, not only in colour', async () => {
      const wrapper = mount(Integrations)
      await flushPromises()
      expect(statusOf(wrapper, 'linear').text()).toBeTruthy()
      expect(wrapper.find('[data-source="linear"]').attributes('data-state')).toBe('noToken')
    })

    it('follows a token saved on this very page', async () => {
      verify.mockResolvedValue({ ok: true, name: 'Dana' })
      const wrapper = mount(Integrations)
      await flushPromises()
      expect(statusOf(wrapper, 'linear').text()).toBe('Not connected')

      await wrapper.find('[data-test="linear-token"]').setValue('lin_api_good')
      await wrapper.find('[data-test="linear-save"]').trigger('click')
      await flushPromises()

      expect(statusOf(wrapper, 'linear').text()).toBe('Connected')
    })
  })

  // What connecting an issue does to the task's title is one preference for
  // both providers, so it sits below the two cards rather than inside either.
  it('toggles the title cleanup, and stores it', async () => {
    const wrapper = mount(Integrations)
    await useSettingsStore().load()
    await flushPromises()

    const toggle = wrapper.find('[data-test="strip-issue-reference"]')
    expect((toggle.element as HTMLInputElement).checked).toBe(true)

    await toggle.setValue(false)
    await flushPromises()
    expect(useSettingsStore().stripIssueReference).toBe(false)
    expect(localStorage.getItem(settingKey('stripIssueReference'))).toBe('false')
  })

  // The descriptions name a settings path; these are that path, one click away.
  it('links out to the page that issues each token', async () => {
    const wrapper = mount(Integrations)
    await flushPromises()

    // Above the buttons and outside their row: getting the token is the step
    // before either of them, and it is a link, not one of the pair.
    const html = wrapper.html()
    expect(html.indexOf('linear-token-link')).toBeLessThan(html.indexOf('linear-save'))
    expect(wrapper.find('[data-test="linear-actions"]').findAll('a')).toHaveLength(0)

    const linear = wrapper.find('[data-test="linear-token-link"]')
    expect(linear.attributes('href')).toBe('https://linear.app/settings/api')
    // leaves the app, and without handing the referrer to either provider
    expect(linear.attributes('target')).toBe('_blank')
    expect(linear.attributes('rel')).toBe('noreferrer')

    // A plain target="_blank" is swallowed by the desktop webview, so the click
    // is taken over. Otherwise this link does nothing at all in the app.
    await linear.trigger('click')
    expect(openExternal).toHaveBeenCalledWith('https://linear.app/settings/api')

    const github = wrapper.find('[data-test="github-token-link"]')
    // The classic form with the scope pre-ticked, deliberately not the
    // fine-grained one: a fine-grained token is bound to a single resource
    // owner and cannot see a repository owned by someone else's account, which
    // is the ordinary case for work tracked here.
    expect(github.attributes('href')).toBe(
      `https://github.com/settings/tokens/new?scopes=repo&description=${encodeURIComponent(APP_NAME)}`,
    )
    expect(github.attributes('target')).toBe('_blank')
    expect(github.attributes('rel')).toBe('noreferrer')
  })

  describe('GitHub', () => {
    it('stores the GitHub token under its own account, leaving Linear alone', async () => {
      secrets.store.linear = 'lin_api_old'
      verifyGh.mockResolvedValue({ ok: true, name: 'dana' })
      const wrapper = mount(Integrations)
      await flushPromises()

      await wrapper.find('[data-test="github-token"]').setValue('ghp_good')
      await wrapper.find('[data-test="github-save"]').trigger('click')
      await flushPromises()

      expect(secrets.store.github).toBe('ghp_good')
      expect(secrets.store.linear).toBe('lin_api_old')
      expect(wrapper.find('[data-test="github-ok"]').text()).toContain('dana')
    })

    it('does not store a token GitHub rejects', async () => {
      verifyGh.mockResolvedValue({ ok: false, message: 'Authentication failed' })
      const wrapper = mount(Integrations)
      await flushPromises()

      await wrapper.find('[data-test="github-token"]').setValue('ghp_bad')
      await wrapper.find('[data-test="github-save"]').trigger('click')
      await flushPromises()

      expect(secrets.store.github ?? null).toBeNull()
      expect(wrapper.find('[data-test="github-error"]').text()).toContain('Authentication failed')
    })

    it('removes only the credential it was asked to remove', async () => {
      secrets.store.linear = 'lin_api_old'
      secrets.store.github = 'ghp_old'
      const wrapper = mount(Integrations)
      await flushPromises()

      await wrapper.find('[data-test="github-remove"]').trigger('click')
      await flushPromises()

      expect(secrets.store.github).toBeNull()
      expect(secrets.store.linear).toBe('lin_api_old')
    })

    // GitHub needs both halves (a token alone leaves the panel with nothing to
    // search), so the page carries the repository picker next to the token,
    // and it follows the token that was just saved without a reload.
    it('offers the repository picker once a token is stored', async () => {
      const wrapper = mount(Integrations)
      await flushPromises()
      expect(wrapper.find('[data-test="github-repos-notoken"]').exists()).toBe(true)

      verifyGh.mockResolvedValue({ ok: true, name: 'dana' })
      await wrapper.find('[data-test="github-token"]').setValue('ghp_good')
      await wrapper.find('[data-test="github-save"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-test="github-repos-notoken"]').exists()).toBe(false)
      expect(listRepos).toHaveBeenCalled()
    })
  })

  describe('Lexware', () => {
    it('offers a Lexware card with its own token field', async () => {
      const wrapper = mount(Integrations)
      await flushPromises()

      expect(wrapper.find('[data-source="lexware"]').exists()).toBe(true)
      expect(wrapper.find('[data-test="lexware-token"]').exists()).toBe(true)
    })

    it('links to the Lexware key page above the save button', async () => {
      const wrapper = mount(Integrations)
      await flushPromises()

      const html = wrapper.html()
      expect(html.indexOf('lexware-token-link')).toBeLessThan(html.indexOf('lexware-save'))
      expect(wrapper.find('[data-test="lexware-token-link"]').attributes('href')).toBe(
        'https://app.lexware.de/addons/public-api',
      )
    })
  })

  it('disables Test and save once the credential store is known unavailable, but not for a rejected token', async () => {
    verify.mockResolvedValue({ ok: false, message: 'Authentication failed' })
    const rejected = mount(Integrations)
    await flushPromises()
    await rejected.find('[data-test="linear-token"]').setValue('lin_api_bad')
    await rejected.find('[data-test="linear-save"]').trigger('click')
    await flushPromises()
    expect(rejected.find('[data-test="linear-save"]').attributes('disabled')).toBeUndefined()

    vi.mocked(getSecret).mockRejectedValueOnce(new SecretUnavailableError('no store'))
    const unavailable = mount(Integrations)
    await flushPromises()
    await unavailable.find('[data-test="linear-token"]').setValue('lin_api_anything')
    expect(unavailable.find('[data-test="linear-save"]').attributes('disabled')).toBeDefined()
  })

  /** In the browser, which has no keychain: the key goes to the server. */
  describe('Linear in the browser', () => {
    beforeEach(() => {
      linear.onServer = true
      secrets.store.linear = 'lin_api_on_this_machine' // never read on the web
    })

    it('says the key is kept on the server', async () => {
      const wrapper = mount(Integrations)
      await flushPromises()

      expect(wrapper.text()).toContain('stored encrypted on the server')
      expect(statusOf(wrapper, 'linear').text()).toBe('Not connected')
    })

    it('stores the key on the server, never in the keychain', async () => {
      const wrapper = mount(Integrations)
      await flushPromises()

      await wrapper.find('[data-test="linear-token"]').setValue('  lin_api_good ')
      await wrapper.find('[data-test="linear-save"]').trigger('click')
      await flushPromises()

      expect(server.key).toBe('lin_api_good')
      expect(setSecret).not.toHaveBeenCalled()
      expect(wrapper.find('[data-test="linear-ok"]').text()).toContain('Ada')
      expect(statusOf(wrapper, 'linear').text()).toBe('Connected')
    })

    it("shows the server's reason when Linear rejects the key", async () => {
      const wrapper = mount(Integrations)
      await flushPromises()

      await wrapper.find('[data-test="linear-token"]').setValue('lin_api_bad')
      await wrapper.find('[data-test="linear-save"]').trigger('click')
      await flushPromises()

      expect(server.key).toBeNull()
      expect(wrapper.find('[data-test="linear-error"]').text()).toBe('Linear rejected the key')
    })

    it('removes the key from the server', async () => {
      server.key = 'lin_api_good'
      const wrapper = mount(Integrations)
      await flushPromises()

      await wrapper.find('[data-test="linear-remove"]').trigger('click')
      await flushPromises()

      expect(server.key).toBeNull()
      expect(deleteSecret).not.toHaveBeenCalled()
      expect(wrapper.find('[data-test="linear-token"]').exists()).toBe(true)
    })
  })
})
