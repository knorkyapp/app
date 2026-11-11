import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { RouterLinkStub, enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useAccountStore } from '@/stores/account'
import { useSyncStore, type SyncStatusView } from '@/stores/sync'
import SyncIndicator from './SyncIndicator.vue'
import { APP_NAME } from '@/config/app'
import { __resetIsPhone, PHONE_MAX_WIDTH } from '@/composables/useIsPhone'
import { mountAttached as baseMountAttached } from '@/components/ui/dialogTesting'
import { withTestRouter } from '@/components/ui/routerTesting'

// what it renders asks for a router; a test that needs routes brings its own
const mountAttached = withTestRouter(baseMountAttached)

const NOW = new Date('2026-09-29T12:00:00.000Z')

const SYNCED: SyncStatusView = {
  state: 'online',
  uploading: false,
  downloading: false,
  lastSyncedAt: '2026-09-29T11:55:00.000Z',
  pending: 0,
  rejections: 0,
  message: null,
}

function setup(status: Partial<SyncStatusView> | null, signedIn = true) {
  setActivePinia(createPinia())
  const account = useAccountStore()
  account.account = signedIn
    ? { endpoint: 'https://auth.example.com', subject: 'u1', email: 'a@example.com', name: null }
    : null
  const sync = useSyncStore()
  sync.status = status === null ? null : { ...SYNCED, ...status }
  const resync = vi.fn<(force?: boolean) => Promise<void>>().mockResolvedValue(undefined)
  sync.resync = resync
  const cancelResync = vi.fn()
  sync.cancelResync = cancelResync
  const wrapper = mountAttached(SyncIndicator, {
    global: { stubs: { RouterLink: RouterLinkStub, teleport: true } },
  })
  return { wrapper, sync, resync, cancelResync }
}

function label(wrapper: ReturnType<typeof setup>['wrapper']) {
  return wrapper.get('[data-test="sync-label"]').attributes('aria-label')
}

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

describe('SyncIndicator', () => {
  beforeEach(() => {
    // Only the clock; everything else runs on real timers.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(NOW)
  })
  afterEach(() => vi.useRealTimers())

  it.each([
    [{ state: 'online' }, 'Synced'],
    [{ state: 'online', uploading: true, pending: 2 }, 'Syncing…'],
    [{ state: 'online', downloading: true }, 'Syncing…'],
    [{ state: 'connecting' }, 'Syncing…'],
    [{ state: 'online', pending: 2 }, '2 changes waiting'],
    [{ state: 'online', pending: 1 }, '1 change waiting'],
    [{ state: 'offline', pending: 4 }, 'Offline — changes are kept'],
    [
      { state: 'paused' },
      `This version of ${APP_NAME} and the sync server don’t match — update ${APP_NAME}, or ask whoever runs the server to update it.`,
    ],
    [{ state: 'signin' }, 'Sign out and sign in again to keep syncing'],
    [{ state: 'stuck' }, 'Sync is stuck'],
    [{ state: 'switched' }, 'Another account’s data is on this device — choose what happens to it'],
    [{ state: 'off' }, 'Sync is off'],
    [{ state: 'elsewhere' }, 'Syncing in another tab'],
  ] as const)('%o reads “%s”', (status, text) => {
    const { wrapper } = setup(status)

    expect(label(wrapper)).toBe(text)
  })

  it('shows when it last synced on hover', async () => {
    const { wrapper } = setup({ state: 'online' })

    await wrapper.get('[data-test="sync-label"]').trigger('mouseenter')

    expect(wrapper.get('[data-test="sync-label"]').attributes('title')).toBe(
      'Last synced 5 minutes ago',
    )
  })

  it('is not shown when signed out', () => {
    const { wrapper } = setup({ state: 'online' }, false)

    expect(wrapper.find('[data-test="sync-indicator"]').exists()).toBe(false)
  })

  /**
   * A device signed in before sync existed has it off and never turns it on
   * by itself; it has to be visible, and lead to where it is turned on.
   */
  it('says sync is off while signed in, its details leading to where it is turned on', async () => {
    const { wrapper } = setup({ state: 'off' })

    expect(label(wrapper)).toBe('Sync is off')
    expect(wrapper.get('[data-test="sync-label"]').classes()).toContain('quiet')
    await wrapper.get('[data-test="sync-label"]').trigger('click')
    const account = wrapper.getComponent<typeof RouterLinkStub>('[data-test="sync-hero-account"]')
    expect(account.props('to')).toBe('/settings/account')
  })

  it('shows the status as an icon, its words only in the tooltip', () => {
    const { wrapper } = setup({ state: 'paused' })

    const link = wrapper.get('[data-test="sync-label"]')
    expect(link.text()).toBe('')
    expect(link.find('svg').exists()).toBe(true)
    expect(link.attributes('title')).toBe(link.attributes('aria-label'))
  })

  it.each([
    [{ state: 'online' }, 'cloud-check'],
    [{ state: 'online', uploading: true }, 'refresh-cw'],
    [{ state: 'online', pending: 3 }, 'cloud-upload'],
    [{ state: 'offline' }, 'cloud-off'],
    [{ state: 'off' }, 'cloud-off'],
    [{ state: 'stuck' }, 'cloud-alert'],
  ] as const)('%o shows the %s icon', (status, icon) => {
    const { wrapper } = setup(status)

    const svg = wrapper.get('[data-test="sync-label"] svg')
    expect(svg.classes().join(' ')).toContain(icon)
  })

  it('says nothing about sync when signed out, even with a status', () => {
    const { wrapper } = setup({ state: 'off' }, false)

    expect(wrapper.find('[data-test="sync-indicator"]').exists()).toBe(false)
  })

  it('is not shown before any status has arrived', () => {
    const { wrapper } = setup(null)

    expect(wrapper.find('[data-test="sync-indicator"]').exists()).toBe(false)
  })

  it('opens the sync details from the label, and closes them again', async () => {
    const { wrapper } = setup({ state: 'paused' })

    expect(wrapper.find('[data-test="sync-panel"]').exists()).toBe(false)
    await wrapper.get('[data-test="sync-label"]').trigger('click')
    expect(wrapper.find('[data-test="sync-panel"]').exists()).toBe(true)
    await wrapper.get('[data-test="sync-panel-close"]').trigger('click')
    expect(wrapper.find('[data-test="sync-panel"]').exists()).toBe(false)
  })

  it('adds the refused changes, linking to the list', () => {
    const { wrapper } = setup({ state: 'online', rejections: 2 })

    const link = wrapper.get('[data-test="sync-rejections"]')
    expect(link.text()).toBe('2 changes were not saved')
    const stub = wrapper
      .findAllComponents(RouterLinkStub)
      .find((c) => c.attributes('data-test') === 'sync-rejections')
    expect(stub?.props('to')).toBe('/settings/sync#sync-rejections')
  })

  it('says nothing about refused changes when there are none', () => {
    const { wrapper } = setup({ state: 'online' })

    expect(wrapper.find('[data-test="sync-rejections"]').exists()).toBe(false)
  })

  it('offers a resync only when stuck', () => {
    expect(setup({ state: 'online' }).wrapper.find('[data-test="sync-resync"]').exists()).toBe(
      false,
    )
    expect(setup({ state: 'stuck' }).wrapper.find('[data-test="sync-resync"]').exists()).toBe(true)
  })

  it('resyncs from the stuck state, through the shared flow', async () => {
    const { wrapper, resync } = setup({ state: 'stuck' })

    await wrapper.get('[data-test="sync-resync"]').trigger('click')

    expect(resync).toHaveBeenCalledOnce()
    expect(wrapper.get('[data-test="sync-resync"]').text()).toBe('Resync from the server')
  })

  it('cannot start a second resync while one runs', async () => {
    const { wrapper, sync } = setup({ state: 'stuck' })
    sync.resyncBusy = true
    await wrapper.vm.$nextTick()

    expect(wrapper.get('[data-test="sync-resync"]').attributes('disabled')).toBeDefined()
  })

  /** The same rule as sign-out: waiting changes are never dropped silently.
   *  Whichever place started the resync, this is where the question shows. */
  it('asks before a resync would drop waiting changes, and can force it', async () => {
    const { wrapper, sync, resync, cancelResync } = setup({ state: 'stuck', pending: 2 })
    expect(wrapper.find('[data-test="pending-dialog"]').exists()).toBe(false)

    sync.resyncPending = 2
    await wrapper.vm.$nextTick()

    expect(wrapper.find('[data-test="pending-dialog"]').exists()).toBe(true)
    expect(wrapper.get('[data-test="pending-force"]').text()).toBe('Resync from the server anyway')

    await wrapper.get('[data-test="pending-force"]').trigger('click')
    expect(resync).toHaveBeenLastCalledWith(true)

    await wrapper.get('[data-test="pending-cancel"]').trigger('click')
    expect(cancelResync).toHaveBeenCalledOnce()
  })

  describe('on a phone', () => {
    beforeEach(() => {
      vi.stubGlobal(
        'matchMedia',
        vi.fn((query: string) => ({
          matches: query === `(max-width: ${PHONE_MAX_WIDTH}px)`,
          addEventListener: () => {},
          removeEventListener: () => {},
        })),
      )
      __resetIsPhone()
    })
    afterEach(() => {
      vi.unstubAllGlobals()
      __resetIsPhone()
    })

    it('says the resync in one word, the full words in its tooltip', () => {
      const button = setup({ state: 'stuck' }).wrapper.get('[data-test="sync-resync"]')
      expect(button.text()).toBe('Resync')
      expect(button.attributes('title')).toBe('Resync from the server')
      // named by the word it shows, so a voice command "click Resync" finds it
      expect(button.attributes('aria-label')).toBeUndefined()
    })

    it('shows the refused changes as a count, the full words in its tooltip', () => {
      const link = setup({ state: 'online', rejections: 3 }).wrapper.get(
        '[data-test="sync-rejections"]',
      )
      expect(link.text()).toBe('3')
      expect(link.attributes('title')).toBe('3 changes were not saved')
      expect(link.attributes('aria-label')).toBe('3 changes were not saved')
    })
  })
})
