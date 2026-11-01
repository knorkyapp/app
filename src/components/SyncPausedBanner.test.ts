import { describe, it, expect, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useAccountStore } from '@/stores/account'
import { useSyncStore, type SyncStatusView } from '@/stores/sync'
import { useUiStore } from '@/stores/ui'
import SyncPausedBanner from './SyncPausedBanner.vue'

const env = vi.hoisted(() => ({ desktop: true }))
vi.mock('@/storage', async () => {
  const actual = await vi.importActual<typeof import('@/storage')>('@/storage')
  return { ...actual, isTauri: () => env.desktop }
})

const PAUSED: SyncStatusView = {
  state: 'paused',
  uploading: false,
  downloading: false,
  lastSyncedAt: null,
  pending: 319,
  rejections: 0,
  message: 'update the app',
}

function setup(status: Partial<SyncStatusView> | null, signedIn = true, desktop = true) {
  env.desktop = desktop
  setActivePinia(createPinia())
  const account = useAccountStore()
  account.account = signedIn
    ? { endpoint: 'https://auth.example.com', subject: 'u1', email: 'a@example.com', name: null }
    : null
  const sync = useSyncStore()
  sync.status = status === null ? null : { ...PAUSED, ...status }
  const wrapper = mount(SyncPausedBanner)
  return { wrapper }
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

  it('opens the sync details on the desktop, which has no page to load again', async () => {
    const { wrapper } = setup({})
    const ui = useUiStore()
    ui.openSyncPanel = vi.fn()

    await wrapper.get('[data-test="sync-paused-details"]').trigger('click')

    expect(ui.openSyncPanel).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-test="sync-paused-reload"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="sync-paused-banner"]').attributes('role')).toBe('alert')
  })

  // In a browser nobody can update anything: the server is the one behind,
  // mid-deploy, so the web app says so calmly and asks nothing.
  it('is a calm hint on the web, with nothing to do', () => {
    const { wrapper } = setup({}, true, false)

    const banner = wrapper.get('[data-test="sync-paused-banner"]')
    expect(banner.text()).toBe(
      'Knorky is being updated. Your changes are saved in this browser and upload as soon as it’s done.',
    )
    expect(banner.classes()).toContain('hint')
    expect(banner.attributes('role')).toBe('status')
    expect(wrapper.findAll('button')).toHaveLength(0)
  })
})
