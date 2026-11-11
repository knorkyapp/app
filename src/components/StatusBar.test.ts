import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { PanelLeftClose, PanelLeftOpen, Check, TriangleAlert } from '@lucide/vue'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { useBreadcrumbsStore } from '@/stores/breadcrumbs'
import { useAccountStore } from '@/stores/account'
import { useSyncStore } from '@/stores/sync'
import StatusBar from './StatusBar.vue'

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/history', component: { template: '<div />' } },
    { path: '/issues', component: { template: '<div />' } },
    { path: '/settings', component: { template: '<div />' } },
    { path: '/settings/account', component: { template: '<div />' } },
  ],
})

/** The Issues entry is desktop-only, and `isTauri()` sniffs this global. */
function pretendDesktop(on: boolean) {
  const w = window as unknown as Record<string, unknown>
  if (on) w.__TAURI_INTERNALS__ = {}
  else delete w.__TAURI_INTERNALS__
}

function mountBar() {
  const pinia = createPinia()
  setActivePinia(pinia)
  return mount(StatusBar, { global: { plugins: [pinia, router] } })
}

describe('StatusBar', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    pretendDesktop(false)
  })
  afterEach(() => pretendDesktop(false))

  it('toggles the sidebar collapsed flag when the button is clicked', async () => {
    const wrapper = mountBar()
    const settings = useSettingsStore()
    expect(settings.sidebarCollapsed).toBe(false)

    const btn = wrapper.find('[data-test="toggle-sidebar"]')
    expect(btn.exists()).toBe(true)
    // an icon alone: a screen reader needs its name, and it follows the state
    const name = btn.attributes('aria-label')
    expect(name).toBeTruthy()

    await btn.trigger('click')
    expect(settings.sidebarCollapsed).toBe(true)
    expect(btn.attributes('aria-label')).not.toBe(name)

    await btn.trigger('click')
    expect(settings.sidebarCollapsed).toBe(false)
  })

  it('renders the correct icon based on collapsed state', async () => {
    const wrapper = mountBar()

    // On mount with default state (expanded), PanelLeftClose should be visible
    expect(wrapper.findComponent(PanelLeftClose).exists()).toBe(true)
    expect(wrapper.findComponent(PanelLeftOpen).exists()).toBe(false)

    // Click the toggle button
    const btn = wrapper.find('[data-test="toggle-sidebar"]')
    await btn.trigger('click')
    await wrapper.vm.$nextTick()

    // After click (collapsed), PanelLeftOpen should be visible
    expect(wrapper.findComponent(PanelLeftOpen).exists()).toBe(true)
    expect(wrapper.findComponent(PanelLeftClose).exists()).toBe(false)
  })

  it('links to the History page', () => {
    const wrapper = mountBar()
    const history = wrapper.find('[data-test="statusbar-history"]')
    expect(history.exists()).toBe(true)
    expect(history.attributes('href')).toContain('/history')
  })

  it('does not host the Issues link (it lives in the right bar)', () => {
    pretendDesktop(true)
    const wrapper = mountBar()
    expect(wrapper.find('[data-test="statusbar-issues"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="statusbar-history"]').exists()).toBe(true)
  })

  it('does not host the Settings link (it lives in the TitleBar)', () => {
    const wrapper = mountBar()
    expect(wrapper.find('[data-test="statusbar-settings"]').exists()).toBe(false)
  })

  it('shows the pending chord indicator while a chord is in progress, and hides it once cleared', async () => {
    const wrapper = mountBar()
    const ui = useUiStore()
    expect(wrapper.find('[data-test="statusbar-chord"]').exists()).toBe(false)

    ui.setPendingChord('Ctrl+K')
    await wrapper.vm.$nextTick()
    const chord = wrapper.find('[data-test="statusbar-chord"]')
    expect(chord.exists()).toBe(true)
    expect(chord.text()).toBe('Ctrl+K')

    ui.setPendingChord(null)
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-test="statusbar-chord"]').exists()).toBe(false)
  })

  it('shows a status flash, styled by tone, and drops it once cleared', async () => {
    const wrapper = mountBar()
    const ui = useUiStore()
    expect(wrapper.find('[data-test="statusbar-flash"]').exists()).toBe(false)

    ui.flashStatus('Backup saved')
    await wrapper.vm.$nextTick()
    const flash = wrapper.find('[data-test="statusbar-flash"]')
    expect(flash.text()).toBe('Backup saved')
    expect(flash.classes()).not.toContain('error')
    // the icon is what makes this readable as a chip rather than stray grey
    // text in the corner, which is easy to miss
    expect(wrapper.findComponent(Check).exists()).toBe(true)

    ui.flashStatus('Backup failed', 'error')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-test="statusbar-flash"]').classes()).toContain('error')
    expect(wrapper.findComponent(TriangleAlert).exists()).toBe(true)
    expect(wrapper.findComponent(Check).exists()).toBe(false)

    ui.clearStatusFlash()
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-test="statusbar-flash"]').exists()).toBe(false)
  })

  it('the status flash lives in a permanent status region', async () => {
    const wrapper = mountBar()
    const ui = useUiStore()
    // There before the first flash: a live region added together with its
    // text is often not read at all.
    const region = () => wrapper.get('[data-test="statusbar-flash-region"]')
    // announced without stealing focus — it reports, it does not interrupt
    expect(region().attributes('role')).toBe('status')
    expect(region().attributes('aria-live')).toBe('polite')
    expect(region().text()).toBe('')

    ui.flashStatus('Backup saved')
    await wrapper.vm.$nextTick()
    expect(region().find('[data-test="statusbar-flash"]').text()).toBe('Backup saved')

    ui.clearStatusFlash()
    await wrapper.vm.$nextTick()
    expect(region().attributes('role')).toBe('status')
  })

  describe('breadcrumbs', () => {
    it('renders the trail the current page published', async () => {
      const wrapper = mountBar()
      // nothing published yet: no empty nav taking up the bar
      expect(wrapper.find('[data-test="breadcrumbs"]').exists()).toBe(false)

      useBreadcrumbsStore().set([{ label: 'Clients', to: '/clients' }, { label: 'Acme' }], Symbol())
      await wrapper.vm.$nextTick()

      const trail = wrapper.find('[data-test="breadcrumbs"]')
      expect(trail.text()).toContain('Clients')
      expect(trail.text()).toContain('Acme')
      // every crumb but the last links; the last is where you already are
      const links = wrapper.findAll('[data-test="breadcrumbs"] a.crumb')
      expect(links).toHaveLength(1)
      expect(links[0].attributes('href')).toBe('/clients')
    })

    it('drops the trail again once the page clears it', async () => {
      const wrapper = mountBar()
      const crumbs = useBreadcrumbsStore()
      const owner = Symbol()
      crumbs.set([{ label: 'History' }], owner)
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-test="breadcrumbs"]').exists()).toBe(true)

      crumbs.clear(owner)
      await wrapper.vm.$nextTick()
      expect(wrapper.find('[data-test="breadcrumbs"]').exists()).toBe(false)
    })
  })

  describe('sync', () => {
    it('shows the sync indicator while signed in with sync on', async () => {
      const wrapper = mountBar()
      expect(wrapper.find('[data-test="sync-indicator"]').exists()).toBe(false)

      useAccountStore().account = {
        endpoint: 'https://auth.example.com',
        subject: 'u1',
        email: null,
        name: null,
      }
      useSyncStore().status = {
        state: 'offline',
        uploading: false,
        downloading: false,
        lastSyncedAt: null,
        pending: 0,
        rejections: 0,
        message: null,
      }
      await wrapper.vm.$nextTick()

      // an icon; its words are the link's name
      expect(wrapper.get('[data-test="sync-label"]').attributes('aria-label')).toBe(
        'Offline — changes are kept',
      )
    })
  })
})
