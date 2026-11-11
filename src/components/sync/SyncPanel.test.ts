import { describe, it, expect, beforeEach, afterEach, onTestFinished, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, RouterLinkStub } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { useAccountStore } from '@/stores/account'
import { useSettingsStore } from '@/stores/settings'
import { useSyncStore, type SyncDiagnostics, type SyncStatusView } from '@/stores/sync'
import { offView } from '@/sync/status'
import { clockReaderFor } from '@/sync/serverClock'
import SyncPanel from './SyncPanel.vue'
import { mountAttached, pressEscape, pressTab, settle } from '@/components/ui/dialogTesting'

vi.mock('@/sync/serverClock', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/sync/serverClock')>()),
  clockReaderFor: vi.fn(),
}))

// The panel is a dialog: one left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

const ONLINE: SyncStatusView = { ...offView(), state: 'online', lastSyncedAt: null }

function details(next: Partial<SyncDiagnostics> = {}): SyncDiagnostics {
  return {
    platform: 'desktop',
    transition: false,
    connected: true,
    subject: 'sub-1',
    paused: false,
    pausedForProtocol: null,
    protocol: 4,
    needsResync: false,
    enabledFor: 'sub-1',
    deviceId: 'device-xyz',
    apiUrl: 'https://api.example',
    credentials: { endpoint: 'https://ps.example', fetchedAt: '2026-10-21T10:00:00.000Z' },
    firstSyncPending: false,
    stream: {
      connected: false,
      downloading: false,
      uploading: false,
      downloadError: {
        message: 'Failed to fetch',
        kind: 'transient',
        since: '2026-10-21T10:00:00.000Z',
      },
      uploadError: null,
      lastSyncedAt: null,
      observedAt: '2026-10-21T10:00:05.000Z',
    },
    queue: {
      total: 120,
      entries: [{ id: 7, txId: 3, op: 'PATCH', table: 'tasks', rowId: 't1', data: { title: 'A' } }],
    },
    logDir: 'C:/logs',
    ...next,
  }
}

function setup(status: Partial<SyncStatusView> = {}) {
  setActivePinia(createPinia())
  const account = useAccountStore()
  account.account = {
    endpoint: 'https://auth.example',
    subject: 'sub-1',
    email: 'a@example.com',
    name: null,
  }
  const sync = useSyncStore()
  sync.status = { ...ONLINE, ...status }
  sync.resync = vi.fn(async () => {})
  sync.diagnostics = vi.fn(async () => details())
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/sync', component: { template: '<div />' } },
    ],
  })
  const wrapper = mountAttached(SyncPanel, {
    global: { plugins: [router], stubs: { RouterLink: RouterLinkStub } },
  })
  return { wrapper, sync, account, router, settings: useSettingsStore() }
}

const text = (w: ReturnType<typeof setup>['wrapper'], test: string) =>
  w.get(`[data-test="${test}"]`).text()

describe('SyncPanel', () => {
  beforeEach(() => vi.mocked(clockReaderFor).mockReset())
  afterEach(() => vi.useRealTimers())

  describe('overview', () => {
    it('says the status, what it means, and the numbers', () => {
      const { wrapper } = setup({ pending: 3, rejections: 0 })
      expect(text(wrapper, 'sync-hero-label')).toBe('3 changes waiting')
      expect(text(wrapper, 'sync-hero-explain')).toBe(
        'Changes made here wait to upload. They go out in a moment.',
      )
      expect(wrapper.find('[data-test="sync-hero-advice"]').exists()).toBe(false)
      expect(text(wrapper, 'sync-tile-pending')).toContain('3')
      expect(text(wrapper, 'sync-tile-last')).toContain('Not yet')
      expect(text(wrapper, 'sync-account')).toBe('a@example.com')
      // the server's address is expert mode's
      expect(wrapper.text()).not.toContain('https://api.example')
    })

    it('offers the resync when stuck, and runs it', async () => {
      const { wrapper, sync } = setup({ state: 'stuck', message: 'boom' })
      expect(text(wrapper, 'sync-hero-advice')).toBe(
        'Resync from the server: it downloads everything again.',
      )
      await wrapper.get('[data-test="sync-hero-resync"]').trigger('click')
      expect(sync.resync).toHaveBeenCalledOnce()
    })

    it('links the refused changes to their list', () => {
      const { wrapper } = setup({ rejections: 2 })
      const tile = wrapper.get('[data-test="sync-tile-rejected"]')
      expect(tile.classes()).toContain('alert')
      expect(tile.getComponent(RouterLinkStub).props('to')).toBe('/settings/sync#sync-rejections')
    })

    it('tells what happened, newest first', async () => {
      const { wrapper, sync } = setup()
      sync.events = [
        { id: 1, at: '2026-10-21T10:00:00.000Z', kind: 'state', state: 'connecting' },
        {
          id: 2,
          at: '2026-10-21T10:00:01.000Z',
          kind: 'state',
          from: 'connecting',
          state: 'online',
        },
        { id: 3, at: '2026-10-21T10:00:02.000Z', kind: 'sent', count: 4 },
      ]
      await flushPromises()
      expect(
        wrapper.findAll('[data-test="sync-event"]').map((e) => e.find('.what').text()),
      ).toEqual(['4 changes uploaded', 'Status now: Online', 'Status at start: Connecting'])
    })

    // a diagnosis for when sync seems stuck: expert mode's, not everyone's
    it('leaves the server test to expert mode', () => {
      const { wrapper } = setup()
      expect(wrapper.find('[data-test="sync-check"]').exists()).toBe(false)
    })
  })

  describe('expert mode', () => {
    async function expert(next?: Partial<SyncDiagnostics> | null) {
      const s = setup()
      s.settings.syncExpertUnlocked = true
      await flushPromises()
      if (next !== undefined)
        s.sync.diagnostics = vi.fn(async () => (next === null ? null : details(next)))
      await s.wrapper.get('[data-test="sync-panel-expert"]').trigger('click')
      await flushPromises()
      return s
    }

    it('tests the server and says how it went', async () => {
      vi.mocked(clockReaderFor).mockReturnValue(async () => ({
        sentAt: 1000,
        serverTime: 1040,
        receivedAt: 1080,
      }))
      const { wrapper } = await expert()
      const run = wrapper.get('[data-test="sync-check-run"]')
      expect(run.text()).toBe('Test server')
      await run.trigger('click')
      await flushPromises()
      expect(text(wrapper, 'sync-check-ok')).toBe('The server answered in 80 ms.')
      expect(text(wrapper, 'sync-check-clock')).toBe(
        "This device's clock agrees with the server's.",
      )
    })

    // after a payment or a change on the login server, without signing out
    it('reloads the account from the server', async () => {
      const s = await expert()
      s.account.refresh = vi.fn(async () => {})
      const reload = s.wrapper.get('[data-test="sync-reload-account"]')
      expect(reload.text()).toBe('Reload account')
      await reload.trigger('click')
      expect(s.account.refresh).toHaveBeenCalledOnce()
    })

    it('says why the server did not answer', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.mocked(clockReaderFor).mockReturnValue(async () => {
        throw new Error('the data server did not answer: refused')
      })
      const { wrapper } = await expert()
      await wrapper.get('[data-test="sync-check-run"]').trigger('click')
      await flushPromises()
      expect(text(wrapper, 'sync-check-failed')).toBe(
        'The server did not answer: the data server did not answer: refused',
      )
    })

    it('switches to every detail, and remembers it', async () => {
      const { wrapper, settings } = await expert()
      expect(settings.syncExpertMode).toBe(true)
      expect(wrapper.find('[data-test="sync-overview"]').exists()).toBe(false)
      expect(text(wrapper, 'sync-fact-deviceId')).toBe('device-xyz')
      expect(text(wrapper, 'sync-fact-endpoint')).toBe('https://ps.example')
      expect(text(wrapper, 'sync-fact-logDir')).toBe('C:/logs')
      expect(text(wrapper, 'sync-fact-downloadError')).toBe('Failed to fetch')
      expect(text(wrapper, 'sync-facts-errors')).toContain('Passes on its own')
      expect(text(wrapper, 'sync-fact-uploadError')).toBe('None')
    })

    it('lists the upload queue and says only the oldest are shown', async () => {
      const { wrapper } = await expert()
      const rows = wrapper.findAll('[data-test="sync-queue-row"]')
      expect(rows).toHaveLength(1)
      expect(rows[0].text()).toContain('Change')
      expect(rows[0].text()).toContain('tasks')
      expect(text(wrapper, 'sync-queue')).toContain('120 changes waiting')
      expect(text(wrapper, 'sync-queue')).toContain('The oldest 1 are shown.')
    })

    it('says so when this browser runs no sync', async () => {
      const { wrapper } = await expert(null)
      expect(text(wrapper, 'sync-expert-none')).toBe('Sync is not running in this browser.')
    })

    it('says why the details could not be read', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const s = setup()
      s.settings.syncExpertUnlocked = true
      await flushPromises()
      s.sync.diagnostics = vi.fn(async () => {
        throw new Error('db closed')
      })
      await s.wrapper.get('[data-test="sync-panel-expert"]').trigger('click')
      await flushPromises()
      expect(text(s.wrapper, 'sync-expert-failed')).toBe('The details could not be read: db closed')
    })

    it('copies the diagnostics without what the changes contain', async () => {
      const writeText = vi.fn<(text: string) => Promise<void>>(async () => {})
      Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
      const { wrapper } = await expert()
      await wrapper.get('[data-test="sync-copy"]').trigger('click')
      await flushPromises()
      const copied = JSON.parse(writeText.mock.calls[0][0] as string)
      expect(copied.details.deviceId).toBe('device-xyz')
      expect(copied.details.queue.entries[0]).not.toHaveProperty('data')
    })

    it('reads the details again every few seconds', async () => {
      vi.useFakeTimers()
      const { sync } = await expert()
      const before = vi.mocked(sync.diagnostics).mock.calls.length
      await vi.advanceTimersByTimeAsync(3_000)
      expect(vi.mocked(sync.diagnostics).mock.calls.length).toBeGreaterThan(before)
    })
  })

  it('opens the details as a page of their own, closing the panel', async () => {
    const { wrapper, router } = setup()
    await router.push('/')
    await wrapper.get('[data-test="sync-panel-open-page"]').trigger('click')
    await flushPromises()
    expect(wrapper.emitted('close')).toHaveLength(1)
    expect(router.currentRoute.value.path).toBe('/sync')
  })

  describe('the app version', () => {
    it('is shown, and the expert switch is not offered at first', () => {
      const { wrapper } = setup()
      expect(text(wrapper, 'sync-version')).toMatch(/^Version \S+$/)
      expect(wrapper.find('[data-test="sync-panel-expert"]').exists()).toBe(false)
    })

    it('unlocks and turns on expert mode after seven clicks', async () => {
      const { wrapper, settings } = setup()
      const version = wrapper.get('[data-test="sync-version"]')
      for (let i = 0; i < 2; i++) await version.trigger('click')
      expect(wrapper.find('[data-test="sync-version-note"]').exists()).toBe(false)
      await version.trigger('click')
      expect(text(wrapper, 'sync-version-note')).toBe('4 more clicks to expert mode')
      await version.trigger('click')
      expect(text(wrapper, 'sync-version-note')).toBe('3 more clicks to expert mode')
      await version.trigger('click')
      await version.trigger('click')
      expect(text(wrapper, 'sync-version-note')).toBe('One more click to expert mode')
      expect(settings.syncExpertMode).toBe(false)
      await version.trigger('click')
      await flushPromises()
      expect(settings.syncExpertUnlocked).toBe(true)
      expect(settings.syncExpertMode).toBe(true)
      expect(wrapper.find('[data-test="sync-expert"]').exists()).toBe(true)
      expect(text(wrapper, 'sync-version-note')).toBe('Expert mode is on.')
      // the switch stays, to go back
      await wrapper.get('[data-test="sync-panel-overview"]').trigger('click')
      expect(settings.syncExpertMode).toBe(false)
      expect(wrapper.find('[data-test="sync-panel-expert"]').exists()).toBe(true)
    })

    it('starts the count again after a pause', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      const { wrapper, settings } = setup()
      const version = wrapper.get('[data-test="sync-version"]')
      for (let i = 0; i < 6; i++) await version.trigger('click')
      vi.setSystemTime(Date.now() + 3_001)
      await version.trigger('click')
      expect(settings.syncExpertUnlocked).toBe(false)
    })
  })

  describe('the keyboard', () => {
    // the status bar's sync button, which opened the panel
    async function openFromButton() {
      const button = document.createElement('button')
      document.body.appendChild(button)
      onTestFinished(() => button.remove())
      button.focus()
      const s = setup()
      await settle()
      return { ...s, button, panel: s.wrapper.get('[data-test="sync-panel"]').element }
    }

    it('is a modal dialog named "Sync details"', async () => {
      const { panel } = await openFromButton()
      expect(panel.getAttribute('role')).toBe('dialog')
      expect(panel.getAttribute('aria-modal')).toBe('true')
      const title = document.getElementById(panel.getAttribute('aria-labelledby')!)
      expect(title?.textContent).toBe('Sync details')
    })

    it('takes the focus and keeps Tab inside', async () => {
      const { panel } = await openFromButton()
      expect(panel.contains(document.activeElement)).toBe(true)
      const first = document.activeElement as HTMLElement
      pressTab(first, { shift: true })
      expect(panel.contains(document.activeElement)).toBe(true)
      expect(document.activeElement).not.toBe(first)
      pressTab(document.activeElement!)
      expect(document.activeElement).toBe(first)
    })

    it('closes on Escape and gives the focus back to the button', async () => {
      const { wrapper, button } = await openFromButton()
      pressEscape(document.activeElement!)
      await settle()
      expect(wrapper.emitted('close')).toHaveLength(1)
      // the status bar removes it on close
      wrapper.unmount()
      await settle()
      expect(document.activeElement).toBe(button)
    })

    it('closes on a click on the backdrop, not on one inside', async () => {
      const { wrapper, panel } = await openFromButton()
      await wrapper.get('[data-test="sync-version"]').trigger('click')
      expect(wrapper.emitted('close')).toBeUndefined()
      panel.parentElement!.click()
      expect(wrapper.emitted('close')).toHaveLength(1)
    })
  })
})
