import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises, RouterLinkStub } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useAccountStore, type Account } from '@/stores/account'
import SidebarAccount from './SidebarAccount.vue'

const ACCOUNT: Account = {
  endpoint: 'https://auth.example.com/oidc',
  subject: 'u-123',
  email: 'ada@example.com',
  name: 'Ada Lovelace',
}

/** Mounts with `who` signed in, or nobody; the store's own load is skipped. */
async function mountAs(who: Account | null, collapsed = false) {
  setActivePinia(createPinia())
  const account = useAccountStore()
  vi.spyOn(account, 'load').mockResolvedValue(undefined)
  account.account = who
  const wrapper = mount(SidebarAccount, {
    props: { collapsed },
    global: { stubs: { RouterLink: RouterLinkStub } },
  })
  await flushPromises()
  return wrapper
}

const link = (w: Awaited<ReturnType<typeof mountAs>>) => w.findComponent(RouterLinkStub)

describe('SidebarAccount', () => {
  beforeEach(() => vi.restoreAllMocks())

  it('offers signing in when nobody is', async () => {
    const wrapper = await mountAs(null)

    expect(wrapper.find('[data-test="sidebar-sign-in"]').text()).toBe('Sign in')
    expect(link(wrapper).props('to')).toBe('/settings/account')
    expect(wrapper.find('[data-test="sidebar-avatar"]').exists()).toBe(false)
  })

  it('shows the account with its initials, and opens it', async () => {
    const wrapper = await mountAs(ACCOUNT)

    expect(wrapper.find('[data-test="sidebar-avatar"]').text()).toBe('AL')
    expect(link(wrapper).find('.who').text()).toBe('Ada Lovelace')
    // the e-mail stays at hand, on hover
    expect(link(wrapper).attributes('title')).toContain('ada@example.com')
    expect(link(wrapper).props('to')).toBe('/settings/account')
    expect(wrapper.find('[data-test="sidebar-sign-in"]').exists()).toBe(false)
  })

  it('takes the initial and the shown name from the e-mail when there is no name', async () => {
    const wrapper = await mountAs({ ...ACCOUNT, name: null, email: 'bob@example.com' })
    expect(wrapper.find('[data-test="sidebar-avatar"]').text()).toBe('B')
    expect(link(wrapper).find('.who').text()).toBe('bob@example.com')
  })

  /** A username-only account has neither: an initial of its opaque ID means nothing. */
  it('shows a person icon when the account has no name or e-mail', async () => {
    const wrapper = await mountAs({ ...ACCOUNT, name: null, email: null })

    expect(wrapper.find('[data-test="sidebar-avatar"]').text()).toBe('')
    expect(wrapper.find('[data-test="sidebar-avatar"] svg').exists()).toBe(true)
  })

  it('shows only the avatar while the sidebar is collapsed', async () => {
    const wrapper = await mountAs(ACCOUNT, true)

    expect(wrapper.find('[data-test="sidebar-avatar"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('Ada Lovelace')
  })
})
