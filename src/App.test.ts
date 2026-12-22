import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { SIDEBAR_MIN_WIDTH, useSettingsStore } from '@/stores/settings'
import { RESIZE_KEY_STEP } from '@/composables/useResizeHandle'
import type { IdleReturn } from '@/composables/useIdleWatcher'
import { useTimerStore } from '@/stores/timer'
import { useBreaksStore } from '@/stores/breaks'
import { DISCOVERY_INTERVAL_MS } from '@/composables/useRemoteTimerDiscovery'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useViewStore } from '@/stores/view'
import { useSyncStore, type SyncStatusView } from '@/stores/sync'
import { useAccountStore } from '@/stores/account'
import App from './App.vue'
import { settingKey } from '@/config/app'
import { mountAttached } from '@/components/ui/dialogTesting'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

// The real idle watcher listens for a Rust event and is a no-op outside the
// desktop shell, so under jsdom App's idle handler would never run. Stand in
// for the watcher and keep the callback App registers, so a test can deliver
// an away episode the way the desktop would.
let onIdleReturn: ((e: IdleReturn) => void) | null = null
vi.mock('@/composables/useIdleWatcher', () => ({
  useIdleWatcher: (cb: (e: IdleReturn) => void) => {
    onIdleReturn = cb
  },
}))

const stub = { template: '<div />' }
const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: stub },
    { path: '/dashboard', component: stub },
    { path: '/clients/new', component: stub },
    { path: '/workspaces/new', component: stub },
    { path: '/client/:id/edit', component: stub },
    { path: '/project/:id/edit', component: stub },
  ],
})

describe('App sidebar entity settings shortcut', () => {
  let pinia: Pinia
  let clientId: string
  let projectId: string

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const ws = await repo.createWorkspace({ name: 'Studio', color: '#333333' })
    const client = await repo.createClient({
      name: 'Acme',
      color: '#ff0000',
      icon: '🚀',
      workspaceId: ws.id,
    })
    clientId = client.id
    // a "loose" project — no client, so the sidebar lists it directly
    const project = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: null,
      workspaceId: ws.id,
    })
    projectId = project.id
  })
  afterEach(() => __setRepository(null))

  async function mountApp() {
    await router.push('/')
    await router.isReady()
    const wrapper = mountAttached(App, { global: { plugins: [pinia, router] } })
    await flushPromises()
    return wrapper
  }

  it('links each client to its settings page', async () => {
    const wrapper = await mountApp()
    const cog = wrapper.find(`[data-test="client-settings-${clientId}"]`)
    expect(cog.exists()).toBe(true)
    expect(cog.attributes('href')).toBe(`/client/${clientId}/edit`)
  })

  it('links each loose project to its settings page', async () => {
    const wrapper = await mountApp()
    const cog = wrapper.find(`[data-test="project-settings-${projectId}"]`)
    expect(cog.exists()).toBe(true)
    expect(cog.attributes('href')).toBe(`/project/${projectId}/edit`)
  })

  it('navigates to the client settings page without selecting the client', async () => {
    const wrapper = await mountApp()
    await wrapper.find(`[data-test="client-settings-${clientId}"]`).trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(`/client/${clientId}/edit`)
  })

  it('keeps the row click selecting the entity rather than navigating', async () => {
    const wrapper = await mountApp()
    const rows = wrapper.findAll('[data-test^="loose-project-link-"]')
    expect(rows.length).toBe(1)
    await rows[0].trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/')
  })
})

describe('App closed-gap prompt reconciles only this device’s own timer', () => {
  let pinia: Pinia

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    localStorage.clear()
  })
  afterEach(() => __setRepository(null))

  async function mountApp() {
    await router.push('/')
    await router.isReady()
    const wrapper = mountAttached(App, { global: { plugins: [pinia, router] } })
    await flushPromises()
    return wrapper
  }

  async function seedRunningEntry(ownerDeviceId: string) {
    const repo = await getRepository()
    const ws = await repo.createWorkspace({ name: 'Studio', color: '#333333' })
    const project = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: null,
      workspaceId: ws.id,
    })
    const task = await repo.createTask({ projectId: project.id, title: 'Build' })
    await repo.startTimer(task.id, '', ownerDeviceId)
  }

  it('does not appear when the only running entry belongs to another device', async () => {
    // Pin this tab's own id so the seeded entry (owned by "device-other") is
    // unambiguously foreign, never "mine" by accident.
    localStorage.setItem(settingKey('browserDeviceId'), 'device-mine')
    await seedRunningEntry('device-other')
    // Well past the 60s threshold: without the ownership check this alone
    // would trip the closed-gap prompt for an entry this device never wrote.
    localStorage.setItem(
      settingKey('timerHeartbeat'),
      new Date(Date.now() - 5 * 60_000).toISOString(),
    )

    const wrapper = await mountApp()

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  })

  it('still appears when this device owns the running entry', async () => {
    // Same setup, but the entry is this device's own — the prompt must still
    // fire, or the ownership check would be silently swallowing real gaps too.
    localStorage.setItem(settingKey('browserDeviceId'), 'device-mine')
    await seedRunningEntry('device-mine')
    localStorage.setItem(
      settingKey('timerHeartbeat'),
      new Date(Date.now() - 5 * 60_000).toISOString(),
    )

    const wrapper = await mountApp()

    expect(wrapper.find('[role="dialog"]').exists()).toBe(true)
  })
})

describe('App idle prompt reconciles only this device’s own timer', () => {
  let pinia: Pinia

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    localStorage.clear()
    onIdleReturn = null
  })
  afterEach(() => __setRepository(null))

  async function mountApp() {
    await router.push('/')
    await router.isReady()
    const wrapper = mountAttached(App, { global: { plugins: [pinia, router] } })
    await flushPromises()
    return wrapper
  }

  async function seedRunningEntry(ownerDeviceId: string) {
    const repo = await getRepository()
    const ws = await repo.createWorkspace({ name: 'Studio', color: '#333333' })
    const project = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: null,
      workspaceId: ws.id,
    })
    const task = await repo.createTask({ projectId: project.id, title: 'Build' })
    await repo.startTimer(task.id, '', ownerDeviceId)
  }

  /** Ten minutes away, well past the five-minute default threshold. Expressed as
   *  an offset from the current instant rather than a literal date, so no
   *  calendar roll can make it stop qualifying. */
  function tenMinutesAway(): IdleReturn {
    return { idleStartIso: new Date(Date.now() - 10 * 60_000).toISOString(), awaySeconds: 600 }
  }

  it('does not prompt when the only running entry belongs to another device', async () => {
    // Idle means "the user stepped away from THIS machine". Closing the
    // desktop's timer at this laptop's idle timestamp, or rolling its credited
    // time back by time the desktop was never away for, is a billing error on
    // another machine's clock.
    localStorage.setItem(settingKey('browserDeviceId'), 'device-mine')
    await seedRunningEntry('device-other')

    const wrapper = await mountApp()
    expect(onIdleReturn).not.toBeNull()
    onIdleReturn!(tenMinutesAway())
    await flushPromises()

    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  })

  it('still prompts when this device owns the running entry', async () => {
    // The other half: without this, the guard could refuse every idle episode
    // and the test above would still pass.
    localStorage.setItem(settingKey('browserDeviceId'), 'device-mine')
    await seedRunningEntry('device-mine')

    const wrapper = await mountApp()
    expect(onIdleReturn).not.toBeNull()
    onIdleReturn!(tenMinutesAway())
    await flushPromises()

    expect(wrapper.find('[role="dialog"]').exists()).toBe(true)
  })
})

describe('App sidebar width', () => {
  let pinia: Pinia

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    localStorage.clear() // the width persists; one test's drag must not seed the next
  })
  afterEach(() => {
    __setRepository(null)
    document.body.classList.remove('panel-dragging')
  })

  async function mountApp() {
    await router.push('/')
    await router.isReady()
    const wrapper = mountAttached(App, { global: { plugins: [pinia, router] } })
    await flushPromises()
    return wrapper
  }

  // jsdom has no PointerEvent constructor; a MouseEvent carries the same
  // clientX the handlers read, and DOM dispatch only matches on `type`
  function firePointer(el: Element, type: string, clientX = 0): void {
    el.dispatchEvent(new MouseEvent(type, { clientX, bubbles: true, cancelable: true }))
  }

  it('drags the sidebar wider and keeps the width in the settings', async () => {
    const wrapper = await mountApp()
    const handle = wrapper.find('[data-test="sidebar-resize"]').element

    // dragging right (220 -> 300) widens by the same 80px
    firePointer(handle, 'pointerdown', 220)
    firePointer(handle, 'pointermove', 300)
    firePointer(handle, 'pointerup', 300)
    await flushPromises()

    expect(useSettingsStore(pinia).sidebarWidth).toBe(300)
    expect(wrapper.find('.shell').attributes('style')).toContain('--sidebar-w: 300px')
  })

  it('never goes below the minimum width', async () => {
    const wrapper = await mountApp()
    const handle = wrapper.find('[data-test="sidebar-resize"]').element

    firePointer(handle, 'pointerdown', 220)
    firePointer(handle, 'pointermove', -500)
    firePointer(handle, 'pointerup', -500)
    await flushPromises()

    expect(useSettingsStore(pinia).sidebarWidth).toBe(SIDEBAR_MIN_WIDTH)
  })

  it('moves the edge with the arrow keys', async () => {
    const wrapper = await mountApp()
    const handle = wrapper.find('[data-test="sidebar-resize"]')
    expect(handle.attributes('role')).toBe('separator')
    expect(handle.attributes('aria-valuenow')).toBe('220')

    await handle.trigger('keydown', { key: 'ArrowRight' })
    expect(useSettingsStore(pinia).sidebarWidth).toBe(220 + RESIZE_KEY_STEP)
    await handle.trigger('keydown', { key: 'ArrowLeft' })
    expect(useSettingsStore(pinia).sidebarWidth).toBe(220)
  })

  it('offers no handle while the sidebar is collapsed', async () => {
    useSettingsStore(pinia).sidebarCollapsed = true
    const wrapper = await mountApp()
    expect(wrapper.find('[data-test="sidebar-resize"]').exists()).toBe(false)
    expect(wrapper.find('.shell').attributes('style')).toContain('--sidebar-w: 60px')
  })
})

describe('App wires up the remote timer discovery beat', () => {
  let pinia: Pinia

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    localStorage.clear()
    // Fake timers must be active before App mounts, or the interval
    // `useRemoteTimerDiscovery` registers on mount is a *real* one that no
    // later `vi.useFakeTimers()` call can retroactively take control of.
    vi.useFakeTimers()
  })
  afterEach(() => {
    __setRepository(null)
    vi.useRealTimers()
  })

  async function mountApp() {
    await router.push('/')
    await router.isReady()
    const wrapper = mountAttached(App, { global: { plugins: [pinia, router] } })
    // flushPromises schedules on a real macrotask, which fake timers now
    // intercept — advance past it instead so pending init() work resolves.
    await vi.advanceTimersByTimeAsync(0)
    return wrapper
  }

  it('knows at launch about a break that is already running', async () => {
    const repo = await getRepository()
    const running = await repo.startBreak('device-other', '')
    const wrapper = await mountApp()
    expect(useBreaksStore(pinia).running?.id).toBe(running.id)
    wrapper.unmount()
  })

  it('shows a timer started on another device after mounting, within one discovery beat', async () => {
    const wrapper = await mountApp()
    const timer = useTimerStore(pinia)
    expect(timer.runningEntries).toHaveLength(0)

    // Another device starts a timer only *after* this app is already up —
    // this is the discovery beat noticing it, not the initial load.
    const repo = await getRepository()
    const ws = await repo.createWorkspace({ name: 'Studio', color: '#333333' })
    const project = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: null,
      workspaceId: ws.id,
    })
    const task = await repo.createTask({ projectId: project.id, title: 'Build' })
    await repo.startTimer(task.id, '', 'device-other')

    await vi.advanceTimersByTimeAsync(DISCOVERY_INTERVAL_MS)

    expect(timer.runningEntries.map((e) => e.taskId)).toContain(task.id)

    wrapper.unmount()
  })
})

const OFF_STATUS: SyncStatusView = {
  state: 'off',
  uploading: false,
  downloading: false,
  lastSyncedAt: null,
  pending: 0,
  rejections: 0,
  message: null,
}

describe('App defers the default workspace to the sync gate', () => {
  let pinia: Pinia

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
  })
  afterEach(() => __setRepository(null))

  async function mountApp() {
    await router.push('/')
    await router.isReady()
    const wrapper = mountAttached(App, { global: { plugins: [pinia, router] } })
    await flushPromises()
    return wrapper
  }

  it('still opens, still gets a default workspace, and still attempts sync.load(), when account.load() throws', async () => {
    // Neither is core to the app working — a broken IPC bridge or a Rust-side
    // rejection here must not turn into a blank screen for someone who just
    // wants to track time. And the two are in separate try/catch blocks: one
    // failing must not skip the other entirely.
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(useAccountStore(pinia), 'load').mockRejectedValue(new Error('bridge is gone'))
    const syncLoadSpy = vi.spyOn(useSyncStore(pinia), 'load').mockResolvedValue(undefined)
    const ws = useWorkspacesStore(pinia)

    const wrapper = await mountApp()

    expect(wrapper.find('[data-test="app-shell"]').exists()).toBe(true)
    expect(ws.allItems).toHaveLength(1)
    expect(syncLoadSpy).toHaveBeenCalled()
    expect(err).toHaveBeenCalled()
    err.mockRestore()
  })

  it('still opens when sync.load() throws', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(useSyncStore(pinia), 'load').mockRejectedValue(new Error('bridge is gone'))
    const ws = useWorkspacesStore(pinia)

    const wrapper = await mountApp()

    expect(wrapper.find('[data-test="app-shell"]').exists()).toBe(true)
    expect(ws.allItems).toHaveLength(1)
    expect(err).toHaveBeenCalled()
    err.mockRestore()
  })

  it('creates no default workspace while the first sync is pending', async () => {
    const sync = useSyncStore(pinia)
    vi.spyOn(sync, 'load').mockResolvedValue(undefined)
    vi.spyOn(sync, 'firstSyncPending').mockResolvedValue(true)
    const ws = useWorkspacesStore(pinia)

    await mountApp()

    expect(ws.allItems).toHaveLength(0)
  })

  it("reads the account's settings once the first sync is done", async () => {
    await (await getRepository()).setAccountSetting('breaks_enabled', true)
    const sync = useSyncStore(pinia)
    vi.spyOn(sync, 'load').mockResolvedValue(undefined)
    vi.spyOn(sync, 'firstSyncPending').mockResolvedValue(false)

    await mountApp()

    expect(useSettingsStore(pinia).breaksEnabled).toBe(true)
  })

  it("leaves the account's settings unread while the first sync is pending", async () => {
    // a device that read them now would hand its own old switch to the account
    await (await getRepository()).setAccountSetting('breaks_enabled', true)
    const sync = useSyncStore(pinia)
    vi.spyOn(sync, 'load').mockResolvedValue(undefined)
    vi.spyOn(sync, 'firstSyncPending').mockResolvedValue(true)

    await mountApp()

    expect(useSettingsStore(pinia).breaksEnabled).toBe(false)
  })

  it('creates the default workspace right away when the first sync is not pending', async () => {
    const sync = useSyncStore(pinia)
    vi.spyOn(sync, 'load').mockResolvedValue(undefined)
    vi.spyOn(sync, 'firstSyncPending').mockResolvedValue(false)
    const ws = useWorkspacesStore(pinia)
    const view = useViewStore(pinia)

    await mountApp()

    expect(ws.allItems).toHaveLength(1)
    expect(view.selectedWorkspaceId).toBe(ws.allItems[0].id)
  })

  it('still creates a default workspace on an install that never signs in', async () => {
    // No mocking at all: `sync.firstSyncPending()` is a genuine no-op outside
    // Tauri (jsdom has no bridge), the ordinary path for a desktop build with
    // sync never turned on.
    const ws = useWorkspacesStore(pinia)

    await mountApp()

    expect(ws.allItems).toHaveLength(1)
  })

  it('creates and selects the default once a pending first sync flips to done', async () => {
    const sync = useSyncStore(pinia)
    vi.spyOn(sync, 'load').mockResolvedValue(undefined)
    const pendingSpy = vi.spyOn(sync, 'firstSyncPending').mockResolvedValue(true)
    const ws = useWorkspacesStore(pinia)
    const view = useViewStore(pinia)

    await mountApp()
    expect(ws.allItems).toHaveLength(0)

    // The first sync actually finishes: a later status event fires (the
    // event-driven trigger), and the watch re-asks the authoritative query,
    // which now says it is done.
    pendingSpy.mockResolvedValue(false)
    sync.status = { ...OFF_STATUS, state: 'online', lastSyncedAt: '2026-01-01T00:00:00.000Z' }
    await flushPromises()

    expect(ws.allItems).toHaveLength(1)
    expect(view.selectedWorkspaceId).toBe(ws.allItems[0].id)
  })

  // Just signed in, the account is still downloading: an empty sidebar must
  // say so, not invite the user to add workspaces and clients they already have.
  it('shows loading instead of the empty hints until the first sync is done', async () => {
    const sync = useSyncStore(pinia)
    vi.spyOn(sync, 'load').mockResolvedValue(undefined)
    const pendingSpy = vi.spyOn(sync, 'firstSyncPending').mockResolvedValue(true)

    const wrapper = await mountApp()

    expect(wrapper.findAll('[data-test="skeleton"]').length).toBeGreaterThan(0)
    expect(wrapper.find('[data-test="sidebar-new-workspace"]').exists()).toBe(false)

    pendingSpy.mockResolvedValue(false)
    sync.status = { ...OFF_STATUS, state: 'online', lastSyncedAt: '2026-01-01T00:00:00.000Z' }
    await flushPromises()

    // an empty account after all: now the hints are true
    expect(wrapper.find('[data-test="skeleton"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('No projects or clients here yet.')
  })

  it('holds the page and the sidebar while the web app catches up with its account', async () => {
    const sync = useSyncStore(pinia)
    vi.spyOn(sync, 'load').mockResolvedValue(undefined)
    vi.spyOn(sync, 'firstSyncPending').mockResolvedValue(false)
    // as when signed in: the launch does not end the wait itself
    vi.spyOn(sync, 'endCatchUp').mockImplementation(() => {})
    sync.beginCatchUp()

    const wrapper = await mountApp()

    expect(wrapper.find('[data-test="catch-up"]').exists()).toBe(true)
    expect(wrapper.findComponent(stub).exists()).toBe(false) // the page waits, unmounted
    expect(wrapper.find('[data-test="sidebar-new-workspace"]').exists()).toBe(false)

    sync.catchingUp = false
    await flushPromises()

    expect(wrapper.find('[data-test="catch-up"]').exists()).toBe(false)
    expect(wrapper.findComponent(stub).exists()).toBe(true)
  })

  // The page used to mount, read everything, make way for the wait and then
  // mount and read it all again.
  it('mounts the page of the signed-in web app once, after the wait', async () => {
    let mounts = 0
    const page = { template: '<div />', mounted: () => void mounts++ }
    router.addRoute({ path: '/counted', component: page })
    localStorage.setItem(settingKey('web.session'), JSON.stringify({ subject: 'u' }))
    const sync = useSyncStore(pinia)
    vi.spyOn(sync, 'load').mockResolvedValue(undefined)
    vi.spyOn(sync, 'firstSyncPending').mockResolvedValue(false)
    const end = vi.spyOn(sync, 'endCatchUp').mockImplementation(() => {})
    await router.push('/counted')
    const wrapper = mountAttached(App, { global: { plugins: [pinia, router] } })
    try {
      expect(sync.catchingUp).toBe(true) // from the first moment
      await flushPromises()
      expect(mounts).toBe(0)

      end.mockRestore()
      sync.endCatchUp()
      await flushPromises()
      expect(mounts).toBe(1)
    } finally {
      wrapper.unmount()
      localStorage.removeItem(settingKey('web.session'))
      await router.push('/')
    }
  })

  it('applies the saved theme before it waits for the database', async () => {
    const sync = useSyncStore(pinia)
    vi.spyOn(sync, 'load').mockResolvedValue(undefined)
    vi.spyOn(sync, 'firstSyncPending').mockResolvedValue(false)
    const begin = vi.spyOn(sync, 'beginCatchUp')
    const load = vi.spyOn(useSettingsStore(pinia), 'load')

    await mountApp()

    // the theme is in the settings: read before the catch-up's database wait
    expect(load).toHaveBeenCalled()
    expect(begin).toHaveBeenCalled()
    expect(load.mock.invocationCallOrder[0]).toBeLessThan(begin.mock.invocationCallOrder[0])
  })

  it('does not act again on a further status event once the default already exists', async () => {
    const sync = useSyncStore(pinia)
    vi.spyOn(sync, 'load').mockResolvedValue(undefined)
    const pendingSpy = vi.spyOn(sync, 'firstSyncPending').mockResolvedValue(false)
    const ws = useWorkspacesStore(pinia)

    await mountApp()
    expect(ws.allItems).toHaveLength(1)

    pendingSpy.mockResolvedValue(false)
    sync.status = { ...OFF_STATUS, state: 'online', lastSyncedAt: '2026-01-01T00:00:00.000Z' }
    await flushPromises()

    // `waitingForFirstSync` was never set (the launch decision was not
    // pending in the first place), so a later status event must not run
    // `ensureDefaultWorkspace()` again and create a second one.
    expect(ws.allItems).toHaveLength(1)
  })

  /** Controls exactly when each `firstSyncPending()` call resolves, so a test
   *  can hold one "in flight" while it fires more events. */
  function deferredFirstSyncPending(sync: ReturnType<typeof useSyncStore>) {
    const resolvers: Array<(pending: boolean) => void> = []
    const spy = vi
      .spyOn(sync, 'firstSyncPending')
      .mockImplementation(() => new Promise<boolean>((resolve) => resolvers.push(resolve)))
    return { spy, resolvers }
  }

  it('does not start a second check while one is already in flight, across two events', async () => {
    const sync = useSyncStore(pinia)
    vi.spyOn(sync, 'load').mockResolvedValue(undefined)
    const { resolvers } = deferredFirstSyncPending(sync)
    const ws = useWorkspacesStore(pinia)

    await mountApp() // the launch's own check is resolvers[0]
    expect(resolvers).toHaveLength(1)
    resolvers[0](true) // still pending
    await flushPromises()

    // First event: nothing else in flight, so this starts its own check.
    sync.status = { ...OFF_STATUS, state: 'connecting' }
    await flushPromises()
    expect(resolvers).toHaveLength(2)

    // Second event, while resolvers[1] is still unresolved: without the
    // guard, this would start a third concurrent check — and if it also
    // landed on "not pending", a second default workspace.
    sync.status = { ...OFF_STATUS, state: 'connecting', pending: 1 }
    await flushPromises()
    expect(resolvers).toHaveLength(2) // no third check started

    resolvers[1](false) // now genuinely done
    await flushPromises()

    expect(ws.allItems).toHaveLength(1)
  })

  it('does not lose a completion that arrives while a check is already in flight', async () => {
    const sync = useSyncStore(pinia)
    vi.spyOn(sync, 'load').mockResolvedValue(undefined)
    const { resolvers } = deferredFirstSyncPending(sync)
    const ws = useWorkspacesStore(pinia)

    await mountApp() // the launch's own check is resolvers[0], still in flight
    expect(resolvers).toHaveLength(1)

    // The real sync finishes while resolvers[0] is still unanswered — its
    // event is deferred (recorded), not lost, because a check is busy.
    sync.status = { ...OFF_STATUS, state: 'online', lastSyncedAt: '2026-01-01T00:00:00.000Z' }
    await flushPromises()
    expect(resolvers).toHaveLength(1) // no concurrent check started

    // resolvers[0]'s own answer is stale — it was asked before the
    // completion above, so it still says "pending". Without re-checking
    // immediately, nothing further would ever prompt another look: the
    // event that would have told us "it's done" already fired once.
    resolvers[0](true)
    await flushPromises()
    expect(resolvers).toHaveLength(2) // re-checked on its own, no new event needed

    resolvers[1](false)
    await flushPromises()

    expect(ws.allItems).toHaveLength(1)
  })

  it('loads the existing workspaces when the re-check after an event is still pending', async () => {
    const sync = useSyncStore(pinia)
    vi.spyOn(sync, 'load').mockResolvedValue(undefined)
    const { resolvers } = deferredFirstSyncPending(sync)
    const ws = useWorkspacesStore(pinia)
    const loadAllSpy = vi.spyOn(ws, 'loadAll')

    await mountApp() // launch check = resolvers[0]
    sync.status = { ...OFF_STATUS, state: 'connecting' } // event during the check
    await flushPromises()
    resolvers[0](true) // still pending -> voided-before re-check = resolvers[1]
    await flushPromises()
    expect(resolvers).toHaveLength(2)
    expect(loadAllSpy).not.toHaveBeenCalled() // launch waits on the re-check

    resolvers[1](true) // still pending
    await flushPromises()

    // The launch branch follows the gate's answer, not the flag: it loads what
    // is there and creates nothing.
    expect(loadAllSpy).toHaveBeenCalled()
    expect(ws.allItems).toHaveLength(0)
  })

  it('falls back to creating the default when the first-sync check fails', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const sync = useSyncStore(pinia)
    vi.spyOn(sync, 'load').mockResolvedValue(undefined)
    vi.spyOn(sync, 'firstSyncPending').mockRejectedValue(new Error('ipc down'))
    const ws = useWorkspacesStore(pinia)

    await mountApp()

    expect(ws.allItems).toHaveLength(1) // no default forever is a broken app
    expect(err).toHaveBeenCalled()
    err.mockRestore()
  })

  it('does not re-check after a failed check even if an event arrived meanwhile', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const sync = useSyncStore(pinia)
    vi.spyOn(sync, 'load').mockResolvedValue(undefined)
    let reject!: (e: Error) => void
    const spy = vi
      .spyOn(sync, 'firstSyncPending')
      .mockImplementation(() => new Promise<boolean>((_, r) => (reject = r)))
    const ws = useWorkspacesStore(pinia)

    await mountApp()
    sync.status = { ...OFF_STATUS, state: 'connecting' }
    await flushPromises()
    reject(new Error('ipc down'))
    await flushPromises()

    expect(spy).toHaveBeenCalledTimes(1)
    expect(ws.allItems).toHaveLength(1)
    err.mockRestore()
  })
})
