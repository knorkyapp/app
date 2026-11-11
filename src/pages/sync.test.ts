import { describe, it, expect, vi } from 'vitest'
import { flushPromises, mount, RouterLinkStub } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useAccountStore } from '@/stores/account'
import { useBreadcrumbsStore } from '@/stores/breadcrumbs'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore } from '@/stores/sync'
import { offView } from '@/sync/status'
import SyncPage from './sync.vue'

function mountPage(signedIn: boolean) {
  setActivePinia(createPinia())
  if (signedIn) {
    useAccountStore().account = {
      endpoint: 'https://auth.example',
      subject: 'sub-1',
      email: 'a@example.com',
      name: null,
    }
  }
  const sync = useSyncStore()
  sync.status = { ...offView(), state: signedIn ? 'online' : 'off' }
  sync.diagnostics = vi.fn(async () => null)
  return mount(SyncPage, { global: { stubs: { RouterLink: RouterLinkStub } } })
}

describe('the sync page', () => {
  it('shows the sync details, titled in the status bar too', () => {
    const wrapper = mountPage(true)
    expect(wrapper.get('h1').text()).toBe('Sync')
    expect(wrapper.get('[data-test="sync-hero-label"]').text()).toBe('Synced')
    // the server test is expert mode's
    expect(wrapper.find('[data-test="sync-check"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="sync-version"]').text()).toMatch(/^Version /)
    expect(JSON.stringify(useBreadcrumbsStore().$state)).toContain('Sync')
  })

  it('switches to expert mode, as the panel does', async () => {
    const wrapper = mountPage(true)
    useSettingsStore().syncExpertUnlocked = true
    await flushPromises()
    await wrapper.get('[data-test="sync-panel-expert"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="sync-expert"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="sync-overview"]').exists()).toBe(false)
  })

  it('offers no connection test while signed out', () => {
    const wrapper = mountPage(false)
    expect(wrapper.get('[data-test="sync-hero-explain"]').text()).toBe(
      'Sync is off on this device. What you enter stays here only.',
    )
    expect(wrapper.find('[data-test="sync-check"]').exists()).toBe(false)
  })
})
