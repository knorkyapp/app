import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, type VueWrapper, enableAutoUnmount } from '@vue/test-utils'
import { mountAttached } from '@/components/ui/dialogTesting'
import { page } from '@/components/ui/menuTesting'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useSettingsStore } from '@/stores/settings'
import { useProjectsStore } from '@/stores/projects'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useTimerStore } from '@/stores/timer'
import { useViewStore } from '@/stores/view'
import { issueProvidersKey, type IssueProvider } from '@/integrations/issues/types'
import { LOOKUP_DEBOUNCE_MS } from '@/integrations/issues/useIssueLookup'
import { useAccountStore } from '@/stores/account'
import { __resetIsPhone, PHONE_MAX_WIDTH } from '@/composables/useIsPhone'
import { LAST_SCOPE_KEY } from '@/composables/useScopeRestore'
import TitleBar from './TitleBar.vue'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/settings', component: { template: '<div />' } },
  ],
})

let taskId: string
let clientId: string
let wrapper: VueWrapper | null = null

function mountBar() {
  const pinia = createPinia()
  setActivePinia(pinia)
  return mountAttached(TitleBar, { global: { plugins: [pinia, router] } })
}

describe('TitleBar', () => {
  beforeEach(async () => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    localStorage.clear()
    const repo = await getRepository()
    const cust = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
    clientId = cust.id
    const p = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: cust.id,
      workspaceId: 'w1',
    })
    taskId = (await repo.createTask({ projectId: p.id, title: 'Build' })).id
  })

  afterEach(async () => {
    // Stop any running timers so the next test starts clean
    const timer = useTimerStore()
    if (timer.runningEntries.length > 0) await timer.stopAll()
    wrapper?.unmount()
    wrapper = null
  })

  it('shows the running task, stops via the toggle, and keeps it for restart', async () => {
    wrapper = mountBar()
    await flushPromises()

    const timer = useTimerStore()
    await timer.start(taskId, '')
    await flushPromises()
    expect(wrapper.text()).toContain('Build')

    await wrapper.find('[data-test="toggle-timer"]').trigger('click')
    await flushPromises()
    expect(timer.primaryEntry).toBeNull()
    expect(timer.lastTaskId).toBe(taskId)
    expect(wrapper.text()).toContain('Build') // still shown for restart

    await wrapper.find('[data-test="toggle-timer"]').trigger('click')
    await flushPromises()
    expect(timer.primaryEntry).not.toBeNull()
  })

  it('holds the coffee cup with breaks on, next to the player in the bar', async () => {
    wrapper = mountBar()
    await flushPromises()
    expect(wrapper.find('[data-test="break-button"]').exists()).toBe(false)

    useSettingsStore().breaksEnabled = true
    await flushPromises()

    expect(wrapper.find('[data-test="titlebar-running"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="break-button"]').exists()).toBe(true)
  })

  it('creates a task through the Add Task modal', async () => {
    wrapper = mountBar()
    await flushPromises()

    useViewStore().selectClient(clientId)
    await flushPromises()

    await wrapper.find('[data-test="open-add-task"]').trigger('click')
    expect(wrapper.find('[data-test="task-title-input"]').exists()).toBe(true)
    await wrapper.find('[data-test="task-title-input"]').setValue('Deploy')
    await wrapper.find('[data-test="task-create"]').trigger('click')
    await flushPromises()

    const all = await (await getRepository()).listTasks({ includeDone: true })
    expect(all.some((t) => t.title === 'Deploy')).toBe(true)
  })

  it('with "Create more" on, stays open and empty for the next task', async () => {
    wrapper = mountBar()
    await flushPromises()
    useViewStore().selectClient(clientId)
    await flushPromises()

    await wrapper.find('[data-test="open-add-task"]').trigger('click')
    await wrapper.find('[data-test="task-create-more"]').trigger('click')
    await wrapper.find('[data-test="task-title-input"]').setValue('First')
    await wrapper.find('[data-test="task-create"]').trigger('click')
    await flushPromises()

    const input = wrapper.find('[data-test="task-title-input"]')
    expect(input.exists()).toBe(true)
    expect((input.element as HTMLTextAreaElement).value).toBe('')
    const all = await (await getRepository()).listTasks({ includeDone: true })
    expect(all.some((t) => t.title === 'First')).toBe(true)
  })

  it("opens Add Task on the client's first real project, not on its tasks without one", async () => {
    await (await getRepository()).ensureDefaultProject({ clientId, name: 'No project' })
    wrapper = mountBar()
    await flushPromises()
    useViewStore().selectClient(clientId)
    await flushPromises()

    await wrapper.find('[data-test="open-add-task"]').trigger('click')
    expect(wrapper.find('[data-test="task-project"]').text()).not.toContain('No project')
  })

  it('opens Add Task in the selected project without a client, shown in the second box', async () => {
    const loose = await (
      await getRepository()
    ).createProject({ name: 'Garden', color: '#00ff00', clientId: null, workspaceId: 'w1' })
    wrapper = mountBar()
    await flushPromises()
    useViewStore().selectLooseProject(loose.id)
    await flushPromises()

    await wrapper.find('[data-test="open-add-task"]').trigger('click')
    expect(wrapper.find('[data-test="task-client"]').text()).toContain('Garden')
    expect(wrapper.find('[data-test="task-project"]').exists()).toBe(false)
    await wrapper.find('[data-test="task-title-input"]').setValue('Weed')
    await wrapper.find('[data-test="task-create"]').trigger('click')
    await flushPromises()

    const all = await (await getRepository()).listTasks({ includeDone: true })
    expect(all.find((t) => t.title === 'Weed')?.projectId).toBe(loose.id)
  })

  it('creates a task already linked to the issue its title names', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const providers: Record<'linear' | 'github', IssueProvider> = {
        linear: {
          id: 'linear',
          configuration: async () => 'ready',
          search: async () => [],
          suggest: async () => [],
          get: async () => null,
          resolve: async () => [
            {
              source: 'linear',
              externalId: 'uuid-1',
              identifier: 'ENG-555',
              title: 'Fix the thing',
              url: 'https://linear.app/x/issue/ENG-555',
              stateName: 'Todo',
              status: null,
              kind: 'issue',
            },
          ],
        },
        github: {
          id: 'github',
          configuration: async () => 'noToken',
          search: async () => [],
          suggest: async () => [],
          get: async () => null,
          resolve: async () => [],
        },
      }
      const pinia = createPinia()
      setActivePinia(pinia)
      wrapper = mountAttached(TitleBar, {
        global: { plugins: [pinia, router], provide: { [issueProvidersKey as symbol]: providers } },
      })
      await flushPromises()
      useViewStore().selectClient(clientId)
      await flushPromises()

      await wrapper.find('[data-test="open-add-task"]').trigger('click')
      await wrapper.find('[data-test="task-title-input"]').setValue('#ENG-555')
      await vi.advanceTimersByTimeAsync(LOOKUP_DEBOUNCE_MS)
      await flushPromises()
      expect(wrapper.find('[data-test="task-issue-match"]').exists()).toBe(true)

      await wrapper.find('[data-test="task-create"]').trigger('click')
      await flushPromises()

      // the task carries the issue's title, and the link exists in storage
      const repo = await getRepository()
      const created = (await repo.listTasks({ includeDone: true })).find(
        (t) => t.title === 'Fix the thing',
      )
      expect(created).toBeDefined()
      expect((await repo.getTaskLink(created!.id))?.identifier).toBe('ENG-555')
      expect(wrapper.find('[data-test="task-title-input"]').exists()).toBe(false) // closed
    } finally {
      vi.useRealTimers()
    }
  })

  it('links to the Settings page next to Add Task', async () => {
    wrapper = mountBar()
    await flushPromises()

    const settings = wrapper.find('[data-test="titlebar-settings"]')
    expect(settings.exists()).toBe(true)
    expect(settings.attributes('href')).toContain('/settings')
  })

  it('starts with the logo on a wide screen: no burger before it', async () => {
    wrapper = mountBar()
    await flushPromises()
    expect(wrapper.find('[data-test="titlebar-brand"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="open-sidebar"]').exists()).toBe(false)
  })

  it('leads from the logo back to the client used last, from anywhere', async () => {
    await router.push('/settings')
    wrapper = mountBar()
    await flushPromises()
    useViewStore().selectClient(clientId)

    const brand = wrapper.find('[data-test="titlebar-brand"]')
    expect(brand.find('[data-test="brand-wordmark"]').exists()).toBe(true)
    expect(brand.classes()).toContain('wordmark')
    await brand.trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/')
    expect(useViewStore().selectedClientId).toBe(clientId)
  })

  it('with nothing selected, the logo opens the client remembered from last time', async () => {
    localStorage.setItem(
      LAST_SCOPE_KEY,
      JSON.stringify({ kind: 'client', id: clientId, projectId: 'all' }),
    )
    await router.push('/settings')
    wrapper = mountBar()
    await flushPromises()
    const view = useViewStore()
    view.selectClient(null)

    await wrapper.find('[data-test="titlebar-brand"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/')
    expect(view.selectedClientId).toBe(clientId)
  })

  it('opens the player popup from the name and navigates via a task name', async () => {
    wrapper = mountBar()
    await flushPromises()

    const timer = useTimerStore()
    await timer.start(taskId, '')
    await flushPromises()

    // clicking the widget's active task opens the popup rather than navigating
    await wrapper.find('[data-test="active-task"]').trigger('click')
    await flushPromises()
    expect(page().find('[data-test="player-pop"]').exists()).toBe(true)

    // clicking a task name in the popup navigates to that task
    await page().find('.running-list .pop-name').trigger('click')
    await flushPromises()

    const view = useViewStore()
    expect(view.selectedClientId).toBe(clientId)
    expect(view.selectedProjectId).not.toBe('all')
  })

  it("holds the player's place until the timers are read, never saying none runs", async () => {
    await useTimerStore().start(taskId, '') // left running last time
    wrapper = mountBar()

    const bar = wrapper.get('[data-test="titlebar-running"]')
    expect(bar.find('[data-test="skeleton"]').exists()).toBe(true)
    expect(bar.text()).not.toContain('No timer running')

    await flushPromises()
    expect(bar.find('[data-test="skeleton"]').exists()).toBe(false)
    expect(wrapper.get('[data-test="active-task"]').text()).toBe('Build')
  })

  it('shows the day total, labelled, before any timer has run', async () => {
    wrapper = mountBar()
    await flushPromises()

    // no task to play, so no player — but the total is in the bar regardless
    expect(wrapper.find('[data-test="active-task"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="today-label"]').text()).toBe('Work today')
    expect(wrapper.find('[data-test="today-total"]').text()).toMatch(/0s$/)
  })

  it("opens a popup of today's tasks when the total is clicked", async () => {
    const repo = await getRepository()
    const today = new Date()
    const start = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
      8,
      0,
      0,
    ).toISOString()
    const end = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
      9,
      0,
      0,
    ).toISOString()
    await repo.createEntry({ taskId, startTime: start, endTime: end })

    wrapper = mountBar()
    await flushPromises()

    expect(page().find('[data-test="today-pop"]').exists()).toBe(false)
    await wrapper.find('[data-test="today-total"]').trigger('click')
    await flushPromises()

    const pop = page().find('[data-test="today-pop"]')
    expect(pop.exists()).toBe(true)
    const rows = page().findAll('[data-test="today-task"]')
    expect(rows).toHaveLength(1)
    expect(rows[0].text()).toContain('Build')
    expect(rows[0].text()).toContain('1h 0m')
  })

  it('today-total reflects a finished 1-hour entry', async () => {
    const repo = await getRepository()
    // Use today's date so the entry falls within todayRange()
    const today = new Date()
    const startTime = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
      8,
      0,
      0,
    ).toISOString()
    const endTime = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate(),
      9,
      0,
      0,
    ).toISOString()
    await repo.createEntry({ taskId, startTime, endTime })

    wrapper = mountBar()
    // what App loads at launch: the clock waits to know what is left out
    await Promise.all([useProjectsStore().loadAll(), useWorkspacesStore().loadAll()])
    await flushPromises()

    // The today total ([data-test="today-total"]) should reflect the 1h finished entry.
    // NowPlaying's session clock ([data-test="task-total"]) shows the LIVE divided
    // session time (starts near 0), NOT the lifetime total.
    expect(wrapper.find('[data-test="today-total"]').text()).toMatch(/1[:.h]/)
  })
})

/** Answers the phone-layout media query; every other query gets a plain "no". */
function fakeScreen(phone: boolean) {
  const answer = (matches: boolean) => ({
    matches,
    addEventListener: () => {},
    removeEventListener: () => {},
  })
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => answer(query === `(max-width: ${PHONE_MAX_WIDTH}px)` && phone)),
  )
}

describe('TitleBar account control', () => {
  beforeEach(() => {
    __setRepository(createMemoryAdapter())
    localStorage.clear()
    __resetIsPhone()
  })
  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    vi.unstubAllGlobals()
    __resetIsPhone()
  })

  async function mountAs(phone: boolean, signedIn: boolean) {
    fakeScreen(phone)
    wrapper = mountBar()
    if (signedIn) {
      useAccountStore().account = {
        endpoint: 'http://localhost:8080',
        subject: 'sub-1',
        email: 'ada@example.com',
        name: null,
      }
    }
    await flushPromises()
    return wrapper
  }

  it('on a phone, signed in: a user menu takes the place of the settings icon', async () => {
    const bar = await mountAs(true, true)
    expect(bar.find('[data-test="user-menu"]').exists()).toBe(true)
    expect(bar.find('[data-test="titlebar-settings"]').exists()).toBe(false)
  })

  it('on a phone, signed out: the settings icon stays', async () => {
    const bar = await mountAs(true, false)
    expect(bar.find('[data-test="user-menu"]').exists()).toBe(false)
    expect(bar.find('[data-test="titlebar-settings"]').exists()).toBe(true)
  })

  it('on a phone, the logo is the round icon alone', async () => {
    const bar = await mountAs(true, false)
    const brand = bar.find('[data-test="titlebar-brand"]')
    expect(brand.find('[data-test="brand-logo"]').exists()).toBe(true)
    expect(brand.find('[data-test="brand-wordmark"]').exists()).toBe(false)
    // without the wordmark's wider sides: at 320px the bar has no room for them
    expect(brand.classes()).not.toContain('wordmark')
  })

  it('on a wide screen, signed in: the settings icon stays', async () => {
    const bar = await mountAs(false, true)
    expect(bar.find('[data-test="user-menu"]').exists()).toBe(false)
    expect(bar.find('[data-test="titlebar-settings"]').exists()).toBe(true)
  })

  it('add_task_and_settings_announce_their_shortcuts', async () => {
    wrapper = mountBar()
    await flushPromises()
    expect(wrapper.get('[data-test="open-add-task"]').attributes('aria-keyshortcuts')).toBe(
      'Control+N',
    )
    expect(wrapper.get('[data-test="titlebar-settings"]').attributes('aria-keyshortcuts')).toBe(
      'Control+,',
    )
  })
})
