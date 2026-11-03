import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { i18n } from '@/i18n'
import { useAccountStore } from '@/stores/account'
import { useToastsStore } from '@/stores/toasts'
import UserMenu from './UserMenu.vue'
import { mountAttached, pressEscape, settle } from '@/components/ui/dialogTesting'
import { focusedText, openWithKeyboard, page, press } from '@/components/ui/menuTesting'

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

async function openMenu(wrapper: ReturnType<typeof setup>['wrapper']) {
  await wrapper.get('[data-test="user-menu"]').trigger('click')
  await settle()
}
const list = () => page().find('[data-test="user-menu-list"]')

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
    expect(list().exists()).toBe(false)

    await openMenu(wrapper)

    const menu = list()
    expect(menu.exists()).toBe(true)
    expect(menu.text()).toContain('ada@example.com')
    expect(page().get('[data-test="user-menu-settings"]').text()).toBe('Settings')
    expect(page().get('[data-test="user-menu-sign-out"]').text()).toBe('Sign out')
  })

  it('goes to Settings and closes', async () => {
    const { wrapper, router } = setup()
    await openMenu(wrapper)

    await page().get('[data-test="user-menu-settings"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.path).toBe('/settings')
    expect(list().exists()).toBe(false)
  })

  it("opens the login server's profile page and closes", async () => {
    const { wrapper, account } = setup()
    account.self = { loginUrl: 'http://localhost:3001/oidc', clientId: 'web', apiUrl: '' }
    account.mode = 'self'
    opened.length = 0
    await openMenu(wrapper)

    const item = page().get('[data-test="user-menu-profile"]')
    expect(item.text()).toBe('Profile')
    await item.trigger('click')
    await settle()

    expect(opened).toEqual(['account-center http://localhost:3001/account'])
    expect(list().exists()).toBe(false)
  })

  it('signs out and closes', async () => {
    const { wrapper, account } = setup()
    const signOut = vi.spyOn(account, 'signOut').mockResolvedValue()
    await openMenu(wrapper)

    await page().get('[data-test="user-menu-sign-out"]').trigger('click')
    await flushPromises()

    expect(signOut).toHaveBeenCalledWith(false) // not forced: a refusal opens the upload guard
    expect(list().exists()).toBe(false)
  })

  it('shows the upload guard when changes still wait to upload', async () => {
    const { wrapper, account } = setup()
    vi.spyOn(account, 'signOut').mockImplementation(async () => {
      account.signOutPending = 3
    })
    await openMenu(wrapper)

    await page().get('[data-test="user-menu-sign-out"]').trigger('click')
    await flushPromises()

    expect(page().find('[data-test="pending-overlay"]').exists()).toBe(true)
  })

  it('says so in a toast, in German, when signing out fails', async () => {
    i18n.global.locale.value = 'de'
    const { wrapper, account } = setup()
    vi.spyOn(account, 'signOut').mockImplementation(async () => {
      account.error = 'network down'
    })
    await openMenu(wrapper)

    await page().get('[data-test="user-menu-sign-out"]').trigger('click')
    await flushPromises()

    const messages = useToastsStore().items.map((t) => t.message)
    expect(messages).toEqual(['Abmelden fehlgeschlagen: network down'])
    expect(account.error).toBeNull()
  })

  it('closes on Escape', async () => {
    const { wrapper } = setup()
    await openMenu(wrapper)

    pressEscape(list().element)
    await settle()

    expect(list().exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('[data-test="user-menu"]').element)
  })

  it('walks its items with the arrow keys, from the keyboard', async () => {
    const { wrapper } = setup()
    await openWithKeyboard(wrapper.get('[data-test="user-menu"]').element)

    expect(focusedText()).toBe('Profile') // the address above is a label, not an item
    press('ArrowDown')
    expect(focusedText()).toBe('Settings')
    press('ArrowDown')
    expect(focusedText()).toBe('Sign out')
    press('ArrowDown')
    expect(focusedText()).toBe('Profile') // round again
  })

  it('gives the focus to the upload guard, and back to the user icon after it', async () => {
    const { wrapper, account } = setup()
    vi.spyOn(account, 'signOut').mockImplementation(async () => {
      account.signOutPending = 3
    })
    const trigger = wrapper.get('[data-test="user-menu"]').element
    await openWithKeyboard(trigger)
    press('End')
    press('Enter')
    await settle()

    const guard = page().get('[data-test="pending-overlay"]').element
    expect(guard.contains(document.activeElement)).toBe(true)

    pressEscape(document.activeElement!)
    await settle()
    expect(account.signOutPending).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })
})
