import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { i18n } from '@/i18n'
import { useAccountStore } from '@/stores/account'
import { useToastsStore } from '@/stores/toasts'
import UserMenu from './UserMenu.vue'
import { mountAttached } from '@/components/ui/dialogTesting'

const opened: string[] = []
vi.mock('@/utils/openExternal', () => ({
  openExternal: vi.fn(),
  // the profile page opens in a window of its own: closing it is the way back
  openExternalWindow: vi.fn(
    async (url: string, name: string) => void opened.push(`${name} ${url}`),
  ),
}))

function makeRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/settings', component: { template: '<div />' } },
    ],
  })
}

function setup() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const account = useAccountStore()
  account.account = {
    endpoint: 'http://localhost:8080',
    subject: 'sub-1',
    email: 'ada@example.com',
    name: null,
  }
  const router = makeRouter()
  const wrapper = mountAttached(UserMenu, { global: { plugins: [pinia, router] } })
  return { wrapper, account, router }
}

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

describe('UserMenu', () => {
  afterEach(() => {
    i18n.global.locale.value = 'en'
    vi.restoreAllMocks()
  })

  beforeEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('is closed until the user icon is clicked', async () => {
    const { wrapper } = setup()
    expect(wrapper.find('[data-test="user-menu-list"]').exists()).toBe(false)

    await wrapper.find('[data-test="user-menu"]').trigger('click')

    const list = wrapper.find('[data-test="user-menu-list"]')
    expect(list.exists()).toBe(true)
    expect(list.text()).toContain('ada@example.com')
    expect(wrapper.find('[data-test="user-menu-settings"]').text()).toBe('Settings')
    expect(wrapper.find('[data-test="user-menu-sign-out"]').text()).toBe('Sign out')
  })

  it('goes to Settings and closes', async () => {
    const { wrapper, router } = setup()
    await wrapper.find('[data-test="user-menu"]').trigger('click')

    await wrapper.find('[data-test="user-menu-settings"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/settings')
    expect(wrapper.find('[data-test="user-menu-list"]').exists()).toBe(false)
  })

  it("opens the login server's profile page and closes", async () => {
    const { wrapper, account } = setup()
    account.self = { loginUrl: 'http://localhost:3001/oidc', clientId: 'web', apiUrl: '' }
    account.mode = 'self'
    opened.length = 0
    await wrapper.find('[data-test="user-menu"]').trigger('click')

    const item = wrapper.find('[data-test="user-menu-profile"]')
    expect(item.text()).toBe('Profile')
    await item.trigger('click')

    expect(opened).toEqual(['account-center http://localhost:3001/account'])
    expect(wrapper.find('[data-test="user-menu-list"]').exists()).toBe(false)
  })

  it('signs out and closes', async () => {
    const { wrapper, account } = setup()
    const signOut = vi.spyOn(account, 'signOut').mockResolvedValue()
    await wrapper.find('[data-test="user-menu"]').trigger('click')

    await wrapper.find('[data-test="user-menu-sign-out"]').trigger('click')
    await flushPromises()

    expect(signOut).toHaveBeenCalledWith(false) // not forced: a refusal opens the upload guard
    expect(wrapper.find('[data-test="user-menu-list"]').exists()).toBe(false)
  })

  it('shows the upload guard when changes still wait to upload', async () => {
    const { wrapper, account } = setup()
    vi.spyOn(account, 'signOut').mockImplementation(async () => {
      account.signOutPending = 3
    })
    await wrapper.find('[data-test="user-menu"]').trigger('click')

    await wrapper.find('[data-test="user-menu-sign-out"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="pending-overlay"]').exists()).toBe(true)
  })

  it('says so in a toast, in German, when signing out fails', async () => {
    i18n.global.locale.value = 'de'
    const { wrapper, account } = setup()
    vi.spyOn(account, 'signOut').mockImplementation(async () => {
      account.error = 'network down'
    })
    await wrapper.find('[data-test="user-menu"]').trigger('click')

    await wrapper.find('[data-test="user-menu-sign-out"]').trigger('click')
    await flushPromises()

    const messages = useToastsStore().items.map((t) => t.message)
    expect(messages).toEqual(['Abmelden fehlgeschlagen: network down'])
    expect(account.error).toBeNull()
  })

  it('closes on Escape', async () => {
    const { wrapper } = setup()
    await wrapper.find('[data-test="user-menu"]').trigger('click')

    await wrapper.find('[data-test="user-menu-list"]').trigger('keydown', { key: 'Escape' })

    expect(wrapper.find('[data-test="user-menu-list"]').exists()).toBe(false)
  })
})
