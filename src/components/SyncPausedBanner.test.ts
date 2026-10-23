import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useAccountStore } from '@/stores/account'
import { useSyncStore, type SyncStatusView } from '@/stores/sync'
import { useUiStore } from '@/stores/ui'
import SyncPausedBanner from './SyncPausedBanner.vue'

const PAUSED: SyncStatusView = {
  state: 'paused',
  uploading: false,
  downloading: false,
  lastSyncedAt: null,
  pending: 319,
  rejections: 0,
  message: 'update the app',
}

function setup(status: Partial<SyncStatusView> | null, signedIn = true) {
  setActivePinia(createPinia())
  const account = useAccountStore()
  account.account = signedIn
    ? { endpoint: 'https://auth.example.com', subject: 'u1', email: 'a@example.com', name: null }
    : null
  const sync = useSyncStore()
  sync.status = status === null ? null : { ...PAUSED, ...status }
  const reload = vi.fn()
  const wrapper = mount(SyncPausedBanner, { props: { reload } })
  return { wrapper, reload }
}

describe('SyncPausedBanner', () => {
  it('spans the app while the server refuses this version, counting what waits', () => {
    const { wrapper } = setup({})

    const banner = wrapper.get('[data-test="sync-paused-banner"]')
    expect(banner.text()).toContain('Sync is paused')
    expect(banner.text()).toContain('stay on this device')
    expect(wrapper.get('[data-test="sync-paused-waiting"]').text()).toBe(
      '319 changes are waiting to upload.',
    )
  })

  it('says so when nothing waits yet', () => {
    const { wrapper } = setup({ pending: 0 })
    expect(wrapper.get('[data-test="sync-paused-waiting"]').text()).toBe('No changes are waiting.')
  })

  it.each([[{ state: 'online' }], [{ state: 'stuck' }], [{ state: 'off' }]] as const)(
    'is not there for %o',
    (status) => {
      const { wrapper } = setup(status)
      expect(wrapper.find('[data-test="sync-paused-banner"]').exists()).toBe(false)
    },
  )

  it('is not there when signed out, or before a status arrived', () => {
    expect(setup({}, false).wrapper.find('[data-test="sync-paused-banner"]').exists()).toBe(false)
    expect(setup(null).wrapper.find('[data-test="sync-paused-banner"]').exists()).toBe(false)
  })

  it('loads the new version on the web, and opens the sync details', async () => {
    const { wrapper, reload } = setup({})
    const ui = useUiStore()
    ui.openSyncPanel = vi.fn()

    await wrapper.get('[data-test="sync-paused-reload"]').trigger('click')
    await wrapper.get('[data-test="sync-paused-details"]').trigger('click')

    expect(reload).toHaveBeenCalledTimes(1)
    expect(ui.openSyncPanel).toHaveBeenCalledTimes(1)
  })
})
