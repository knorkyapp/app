import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  mount as baseMount,
  flushPromises,
  enableAutoUnmount,
  type DOMWrapper,
} from '@vue/test-utils'
import { mountAttached as baseMountAttached, settle } from '@/components/ui/dialogTesting'
import { page } from '@/components/ui/menuTesting'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useViewStore } from '@/stores/view'
import { useTimerStore } from '@/stores/timer'
import { useToastsStore } from '@/stores/toasts'
import { useProjectsStore } from '@/stores/projects'
import { useSyncStore } from '@/stores/sync'
import { i18n } from '@/i18n'
import { DONE_FOLD_MS, DONE_HOLD_MS } from '@/utils/doneTransition'
import Tasks from './index.vue'
import { withTestRouter } from '@/components/ui/routerTesting'

// what it renders asks for a router; a test that needs routes brings its own
const mount = withTestRouter(baseMount)
const mountAttached = withTestRouter(baseMountAttached)

/**
 * Click a card's done lane and let its hold-then-fold play out. The card only
 * tells the page once the row has folded shut (see TaskCard), so the clock
 * has to be stepped through both before the store hears anything.
 */
async function markDone(scope: { find: (s: string) => DOMWrapper<Element> }) {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  try {
    await scope.find('[data-test="done"]').trigger('click')
    await vi.advanceTimersByTimeAsync(DONE_HOLD_MS + DONE_FOLD_MS)
  } finally {
    vi.useRealTimers()
  }
  await flushPromises()
}

describe('Tasks page (merged timer + tasks)', () => {
  // unmount every mounted wrapper after each test so leaked component effects
  // (timer.init on mount, rAF clocks, watchers) can't bleed into the next test
  enableAutoUnmount(afterEach)

  // the Done section links to /done; these tests do not install a router
  const routerLinkStub = {
    RouterLink: { props: ['to'], template: '<a :href="String(to)"><slot /></a>' },
  }

  beforeEach(async () => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const cust = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
    const p = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: cust.id,
      workspaceId: 'w1',
    })
    await repo.createTask({ projectId: p.id, title: 'Build' })
  })

  it('navigates to the client edit page from the settings gear', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<div />' } },
        { path: '/client/:id/edit', component: { template: '<div />' } },
      ],
    })
    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia, router] } })
    await router.isReady()
    await flushPromises()

    await wrapper.find('[data-test="client-menu"]').trigger('click')
    await settle()
    await page().get('[data-test="client-menu-settings"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toMatch(/^\/client\/.+\/edit$/)
  })

  it("opens the client's reports from the heading itself, not just the button", async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<div />' } },
        { path: '/reports', component: { template: '<div />' } },
      ],
    })
    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia, router] } })
    await router.isReady()
    await flushPromises()

    await wrapper.find('[data-test="client-reports-link"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/reports')
    expect(router.currentRoute.value.query.client).toBe(useViewStore().selectedClientId)
  })

  // The card is the only list view of a task, so a tag put on it in the drawer
  // has to be visible from the list too — otherwise tagging is write-only.
  it("shows a task's tags on its card", async () => {
    const repo = await getRepository()
    const tag = await repo.createTag({ workspaceId: 'w1', name: 'Urgent', color: '#d23b3b' })
    const [task] = await repo.listTasks()
    await repo.updateTask({ ...task, tagIds: [tag.id] }, task)

    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia], stubs: routerLinkStub } })
    await flushPromises()

    const chips = wrapper.findAll('[data-test="task-tag"]')
    expect(chips).toHaveLength(1)
    expect(chips[0].text()).toBe('Urgent')
  })

  it('badges the header with the client own colour and glyph', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia], stubs: routerLinkStub } })
    await flushPromises()

    const dot = wrapper.find('.scope-dot')
    expect(dot.exists()).toBe(true)
    // no icon was set on the seeded client, so the badge falls back to its initial
    expect(dot.text()).toBe('A')
    expect(dot.attributes('style')).toContain('rgb(255, 0, 0)')
  })

  it('never offers a first project while it restores the client used last', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia], stubs: routerLinkStub } })
    // every render on the way in: the skeleton, then the client's page, nothing between
    const seen = new Set<string>()
    for (let i = 0; i < 40; i++) {
      await nextTick()
      if (wrapper.find('[data-test="tasks-start"]').exists()) seen.add('start')
      if (wrapper.find('[data-test="loading-hint"]').exists()) seen.add('hint')
      await Promise.resolve()
    }
    await flushPromises()

    expect([...seen]).toEqual([])
    expect(wrapper.find('[data-test="skeleton"]').exists()).toBe(false)
    expect(wrapper.find('.scope').text()).toContain('Acme')
    expect(wrapper.text()).toContain('Build')
  })

  describe('while the data is still on its way', () => {
    beforeEach(() => __setRepository(createMemoryAdapter())) // an empty device

    it('says it is loading, not "add a client", while the account downloads', async () => {
      const pinia = createPinia()
      setActivePinia(pinia)
      useSyncStore().firstSyncWaiting = true // just signed in
      const wrapper = mountAttached(Tasks, { global: { plugins: [pinia], stubs: routerLinkStub } })
      await flushPromises()

      expect(wrapper.find('[data-test="skeleton"]').text()).toBe('Loading…')
      expect(wrapper.find('[data-test="tasks-start"]').exists()).toBe(false)
      expect(wrapper.find('.scope').exists()).toBe(false)
    })

    it('says it is loading before the first read of the clients has finished', () => {
      setActivePinia(createPinia())
      const wrapper = mountAttached(Tasks, { global: { stubs: routerLinkStub } })
      // no flushPromises: the page's own load has not come back yet
      expect(wrapper.find('[data-test="skeleton"]').exists()).toBe(true)
      expect(wrapper.find('[data-test="tasks-start"]').exists()).toBe(false)
    })

    it('invites a first project or client once it is known there are none', async () => {
      const pinia = createPinia()
      setActivePinia(pinia)
      const wrapper = mountAttached(Tasks, { global: { plugins: [pinia], stubs: routerLinkStub } })
      await flushPromises()

      expect(wrapper.find('[data-test="skeleton"]').exists()).toBe(false)
      const start = wrapper.find('[data-test="tasks-start"]')
      expect(start.text()).toContain('A client is optional')
      expect(start.find('[data-test="start-new-project"]').text()).toBe('New project')
      expect(start.find('[data-test="start-new-client"]').text()).toBe('New client')
      expect(wrapper.find('.scope').text()).toBe('Start tracking time')
    })

    it('starts tracking with a project that has no client', async () => {
      const pinia = createPinia()
      setActivePinia(pinia)
      useViewStore().selectWorkspace('w1')
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [{ path: '/', component: Tasks }],
      })
      await router.push('/')
      const wrapper = mountAttached(Tasks, {
        global: { plugins: [pinia, router], stubs: routerLinkStub },
      })
      await flushPromises()
      await wrapper.find('[data-test="start-new-project"]').trigger('click')
      await wrapper.find('[data-test="project-name-input"]').setValue('Garden')
      await wrapper.find('[data-test="project-create"]').trigger('click')
      await flushPromises()

      const created = useProjectsStore().items.find((p) => p.name === 'Garden')
      expect(created?.clientId).toBeNull()
      expect(useViewStore().selectedLooseProjectId).toBe(created?.id)
      expect(wrapper.find('[data-test="tasks-start"]').exists()).toBe(false)
      expect(wrapper.find('.scope').text()).toContain('Garden')
    })

    it('opens a project without a client when there are no clients', async () => {
      const repo = await getRepository()
      await repo.createProject({
        name: 'Garden',
        color: '#00ff00',
        clientId: null,
        workspaceId: 'w1',
      })
      const pinia = createPinia()
      setActivePinia(pinia)
      const wrapper = mountAttached(Tasks, { global: { plugins: [pinia], stubs: routerLinkStub } })
      await flushPromises()

      expect(wrapper.find('[data-test="tasks-start"]').exists()).toBe(false)
      expect(wrapper.find('.scope').text()).toContain('Garden')
    })

    it('says it in German too', async () => {
      i18n.global.locale.value = 'de'
      try {
        const pinia = createPinia()
        setActivePinia(pinia)
        const wrapper = mountAttached(Tasks, {
          global: { plugins: [pinia], stubs: routerLinkStub },
        })
        await flushPromises()
        expect(wrapper.find('.scope').text()).toBe('Zeiterfassung starten')
        expect(wrapper.find('[data-test="start-new-client"]').text()).toBe('Neuer Kunde')
      } finally {
        i18n.global.locale.value = 'en'
      }
    })

    it('says "Lädt…" in German', async () => {
      i18n.global.locale.value = 'de'
      try {
        const pinia = createPinia()
        setActivePinia(pinia)
        useSyncStore().firstSyncWaiting = true
        const wrapper = mountAttached(Tasks, {
          global: { plugins: [pinia], stubs: routerLinkStub },
        })
        await flushPromises()
        expect(wrapper.find('[data-test="skeleton"]').text()).toBe('Lädt…')
      } finally {
        i18n.global.locale.value = 'en'
      }
    })
  })

  it('offers adding a project at the end of the project pills, not in the header', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia], stubs: routerLinkStub } })
    await flushPromises()

    const add = wrapper.find('[data-test="add-project"]')
    expect(add.exists()).toBe(true)
    expect(wrapper.find('.tabs [data-test="add-project"]').exists()).toBe(true)
    expect(wrapper.find('.scopebar [data-test="add-project"]').exists()).toBe(false)
    // an action, not another filter to select
    expect(add.classes()).toContain('tab-add')
    expect(add.classes()).not.toContain('tab')
  })

  it('keeps the stats inside the header rather than as a card of their own', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia], stubs: routerLinkStub } })
    await flushPromises()

    const stats = wrapper.find('.stat-bar')
    expect(stats.exists()).toBe(true)
    expect(stats.classes()).not.toContain('card')
    // and it sits within the header block, not as a sibling below it
    expect(wrapper.find('.scopebar .stat-bar').exists()).toBe(true)
  })

  it('highlights the task flagged in the view store', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia] } })
    await flushPromises()

    const card = wrapper.find('[data-test="task-card"]')
    expect(card.exists()).toBe(true)
    const taskId = card.attributes('data-task-id')!

    useViewStore().highlightTask(taskId)
    await flushPromises()
    expect(wrapper.find('[data-test="task-card"]').classes()).toContain('highlighted')
  })

  it('shows the days worked above the tasks, and no tracked total or earnings', async () => {
    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()
    expect(wrapper.find('[data-test="days-month"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="total-time"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="earned"]').exists()).toBe(false)
  })

  it("keeps the client's menu in the DOM without needing hover, and no pencil", async () => {
    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()
    const menu = wrapper.find('[data-test="client-menu"]')
    expect(menu.exists()).toBe(true)
    // no opacity-0 / hover-gated class left on it
    expect(menu.attributes('class')).toBe('more-btn')
    expect(wrapper.find('.scopebar .lucide-pencil').exists()).toBe(false)
  })

  it('puts the client menu right after the Reports button', async () => {
    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()
    const actions = wrapper.get('.scopebar-actions')
    const tests = actions.findAll('[data-test]').map((e) => e.attributes('data-test'))
    expect(tests).toEqual(['scope-reports', 'client-menu'])
    expect(wrapper.find('.scope-title [data-test="client-menu"]').exists()).toBe(false)
  })

  it("the heading's plus opens a new task in that project", async () => {
    const repo = await getRepository()
    const website = (await repo.listProjects()).find((p) => p.name === 'Website')!
    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()
    const plus = wrapper.get(`.group-head [data-test="group-add-task-${website.id}"]`)
    expect(plus.attributes('aria-label')).toBe('New task in Website')
    await plus.trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="task-title-input"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="task-project"]').text()).toContain('Website')
  })

  it("a client's only project shows its heading with a menu", async () => {
    const repo = await getRepository()
    const website = (await repo.listProjects()).find((p) => p.name === 'Website')!
    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()
    expect(wrapper.findAll('.group-head h2').map((h) => h.text())).toEqual(['Website'])
    expect(wrapper.find(`.group-head [data-test="project-menu-${website.id}"]`).exists()).toBe(true)
  })

  it("a picked pill keeps its project's heading", async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const repo = await getRepository()
    const website = (await repo.listProjects()).find((p) => p.name === 'Website')!
    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia] } })
    await flushPromises()
    useViewStore().selectProject(website.id)
    await flushPromises()
    expect(wrapper.findAll('.group-head h2').map((h) => h.text())).toEqual(['Website'])
  })

  it('tasks without a project alone show no heading', async () => {
    const repo = await getRepository()
    const acme = (await repo.listClients())[0]
    const website = (await repo.listProjects()).find((p) => p.name === 'Website')!
    await repo.archiveProject(website.id)
    const own = await repo.ensureDefaultProject({ clientId: acme.id, name: 'No project' })
    await repo.createTask({ projectId: own.id, title: 'Loose end' })
    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()
    expect(wrapper.text()).toContain('Loose end')
    expect(wrapper.find('.group-head').exists()).toBe(false)
  })

  it('renders the scope header as a page title, not a card', async () => {
    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()
    const head = wrapper.find('header.scopebar')
    expect(head.exists()).toBe(true)
    expect(head.classes()).not.toContain('card')
  })

  it('shows the work-goal widget only when the selected client has a goal', async () => {
    // seeded client has no goal -> widget hidden
    const noGoal = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()
    expect(noGoal.find('[data-test="work-goal-card"]').exists()).toBe(false)
    noGoal.unmount()

    // give the client a goal, remount -> widget shown on the client page
    const repo = await getRepository()
    const [c] = await repo.listAllClients()
    await repo.updateClient({ ...c, goals: [{ label: '', minutes: 3600 }] }, c)
    const withGoal = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()
    expect(withGoal.find('[data-test="work-goal-card"]').exists()).toBe(true)

    // on the Tasks page it renders as the COMPACT variant
    expect(withGoal.find('[data-test="goal-compact-total"]').exists()).toBe(true)
    expect(withGoal.find('[data-test="goal-month-stats"]').exists()).toBe(false)
  })

  it('expands the goal widget via the header chevron', async () => {
    const repo = await getRepository()
    const [c] = await repo.listAllClients()
    await repo.updateClient({ ...c, goals: [{ label: '', minutes: 3600 }] }, c)
    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()

    expect(wrapper.find('[data-test="work-goal-card"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="goal-compact-total"]').exists()).toBe(true) // compact by default
    expect(wrapper.find('[data-test="goal-month-stats"]').exists()).toBe(false)

    await wrapper.find('[data-test="goal-expand"]').trigger('click')
    await flushPromises()

    // now the full card: month stats + the month grid, no compact total
    expect(wrapper.find('[data-test="goal-compact-total"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="goal-month-stats"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="goal-month-grid"]').exists()).toBe(true)

    // and the chevron collapses it again
    await wrapper.find('[data-test="goal-collapse"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="goal-compact-total"]').exists()).toBe(true)
  })

  it('opens the info drawer and saves a description', async () => {
    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()

    await wrapper.find('[data-test="task-card"]').trigger('click')
    expect(wrapper.find('[data-test="task-drawer"]').exists()).toBe(true)
    await flushPromises() // the drawer reads the description

    await wrapper.find('[data-test="md-empty"]').trigger('click')
    const ta = wrapper.find('[data-test="md-input"]')
    await ta.setValue('Spec notes')
    await ta.trigger('blur')
    await flushPromises()

    const repo = await getRepository()
    const build = (await repo.listTasks({ includeDone: true })).find((t) => t.title === 'Build')!
    expect(await repo.taskDescription(build.id)).toBe('Spec notes')
  })

  it('shows the task card and starts/stops its timer', async () => {
    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()
    expect(wrapper.text()).toContain('Build')

    await wrapper.find('[data-test="start"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="stop"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="stop"] [data-test="stop-icon"]').exists()).toBe(true)

    await wrapper.find('[data-test="stop"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="start"]').exists()).toBe(true)
  })

  it('confirms before starting a completed task, then reactivates on confirm', async () => {
    const wrapper = mountAttached(Tasks, {
      global: { plugins: [createPinia()], stubs: routerLinkStub },
    })
    await flushPromises()
    await markDone(wrapper) // complete Build
    expect(wrapper.find('.done-list').text()).toContain('Build')

    // play on a done task opens the confirm dialog and does NOT start the timer
    await wrapper.find('.done-list [data-test="start"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="confirm-dialog"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="stop"]').exists()).toBe(false)

    // confirm -> reactivate + start (task returns to the active list)
    await wrapper.find('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="confirm-dialog"]').exists()).toBe(false)
    const repo = await getRepository()
    const buildId = (await repo.listTasks({ includeDone: true })).find(
      (t) => t.title === 'Build',
    )!.id
    expect(useTimerStore().isTaskRunning(buildId)).toBe(true)
    expect(wrapper.find('ul.cards:not(.done-list)').text()).toContain('Build')
  })

  it('cancels the confirm and starts nothing', async () => {
    const wrapper = mountAttached(Tasks, {
      global: { plugins: [createPinia()], stubs: routerLinkStub },
    })
    await flushPromises()
    await markDone(wrapper)
    await wrapper.find('.done-list [data-test="start"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="confirm-dialog"]').exists()).toBe(true)

    await wrapper.find('[data-test="confirm-cancel"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="confirm-dialog"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="stop"]').exists()).toBe(false)
    expect(wrapper.find('.done-list').text()).toContain('Build') // still completed
  })

  it('keeps the task in the list after the timer is stopped externally (TopBar)', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const repo = await getRepository()
    const buildId = (await repo.listTasks({ includeDone: true })).find(
      (t) => t.title === 'Build',
    )!.id

    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia] } })
    await flushPromises()
    expect(wrapper.text()).toContain('Build')

    const timer = useTimerStore()
    const entry = await timer.start(buildId, '')
    await flushPromises()
    await timer.stop(entry.id) // simulate stopping from the global TopBar
    await flushPromises()

    expect(wrapper.text()).toContain('Build')
  })

  it('keeps a ticked task in the open list for a beat before it moves', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const wrapper = mountAttached(Tasks, {
        global: { plugins: [createPinia()], stubs: routerLinkStub },
      })
      await flushPromises()
      await wrapper.find('[data-test="done"]').trigger('click')
      await vi.advanceTimersByTimeAsync(DONE_HOLD_MS / 2)

      // still an open task, shown as ticked and struck through, nothing stored
      const card = wrapper.find('ul.cards:not(.done-list) [data-test="task-card"]')
      expect(card.exists()).toBe(true)
      expect(card.classes()).toContain('leaving')
      expect(wrapper.find('.done-section').exists()).toBe(false)
      const repo = await getRepository()
      expect((await repo.listTasks({ includeDone: true }))[0].done).toBe(false)

      await vi.advanceTimersByTimeAsync(DONE_HOLD_MS + DONE_FOLD_MS)
      await flushPromises()
      expect(wrapper.find('.done-list').text()).toContain('Build')
    } finally {
      vi.useRealTimers()
    }
  })

  it('marks a task done so it moves into the Done section', async () => {
    const wrapper = mountAttached(Tasks, {
      global: { plugins: [createPinia()], stubs: routerLinkStub },
    })
    await flushPromises()
    await markDone(wrapper)
    // out of the active list, into the collapsible Done section
    expect(wrapper.find('ul.cards:not(.done-list)').text()).not.toContain('Build')
    expect(wrapper.find('.done-section').exists()).toBe(true)
    expect(wrapper.find('.done-list').text()).toContain('Build')
    // done tasks are grouped under a relative-date heading
    const seps = wrapper.findAll('[data-test="done-date-sep"]')
    expect(seps.length).toBe(1)
    expect(seps[0].text().length).toBeGreaterThan(0)
  })

  it('folds the Done section with a button of its own, the open-page button beside it', async () => {
    const wrapper = mountAttached(Tasks, {
      global: { plugins: [createPinia()], stubs: routerLinkStub },
    })
    await flushPromises()
    await markDone(wrapper)
    const toggle = wrapper.get('[data-test="done-toggle"]')
    const list = wrapper.get('.done-list').element.parentElement!
    expect(toggle.element.tagName).toBe('BUTTON')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(toggle.attributes('aria-controls')).toBe(list.id)
    expect(list.style.display).toBe('none')
    // no control inside another
    expect(toggle.find('button, a').exists()).toBe(false)
    expect(wrapper.find('summary').exists()).toBe(false)

    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(list.style.display).toBe('')
  })

  it('offers an undo toast when a task is marked done and reverts on undo', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mountAttached(Tasks, {
      global: { plugins: [pinia], stubs: routerLinkStub },
    })
    await flushPromises()

    await markDone(wrapper)

    const toasts = useToastsStore()
    expect(toasts.items).toHaveLength(1)
    expect(toasts.items[0].message).toContain('Build')
    expect(wrapper.find('.done-list').text()).toContain('Build')

    // undo -> task returns to the active list and the toast clears
    toasts.runAction(toasts.items[0].id)
    await flushPromises()
    expect(wrapper.find('ul.cards:not(.done-list)').text()).toContain('Build')
    expect(toasts.items).toHaveLength(0)
  })

  it('stops the running timer when its task is marked done', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mountAttached(Tasks, {
      global: { plugins: [pinia], stubs: routerLinkStub },
    })
    await flushPromises()

    await wrapper.find('[data-test="start"]').trigger('click')
    await flushPromises()
    expect(useTimerStore().primaryEntry).not.toBeNull()

    await markDone(wrapper)

    // timer stopped and the task moved into the Done section
    expect(useTimerStore().primaryEntry).toBeNull()
    expect(wrapper.find('.done-list').text()).toContain('Build')
  })

  it('lists done tasks in a collapsible Done section after the active ones', async () => {
    const repo = await getRepository()
    const projId = (await repo.listProjects()).find((p) => p.name === 'Website')!.id
    const t2 = await repo.createTask({ projectId: projId, title: 'Finished' })
    await repo.setTaskDone(t2.id, true)

    const wrapper = mountAttached(Tasks, {
      global: { plugins: [createPinia()], stubs: routerLinkStub },
    })
    await flushPromises()

    expect(wrapper.find('.done-section').exists()).toBe(true)
    const titles = wrapper.findAll('[data-test="task-title"]').map((w) => w.text())
    expect(titles).toEqual(['Build', 'Finished']) // active first, then the done section
    expect(wrapper.find('.done-list').text()).toContain('Finished')
    expect(wrapper.find('ul.cards:not(.done-list)').text()).not.toContain('Finished')
  })

  it('starting a done task moves it back to active and runs it', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const repo = await getRepository()
    const projId = (await repo.listProjects()).find((p) => p.name === 'Website')!.id
    const t2 = await repo.createTask({ projectId: projId, title: 'Resume me' })
    await repo.setTaskDone(t2.id, true)

    const wrapper = mountAttached(Tasks, {
      global: { plugins: [pinia], stubs: routerLinkStub },
    })
    await flushPromises()

    const startBtns = wrapper.findAll('[data-test="start"]')
    await startBtns[startBtns.length - 1].trigger('click') // the done task's start
    await flushPromises()

    // starting a completed task asks for confirmation first
    expect(wrapper.find('[data-test="confirm-dialog"]').exists()).toBe(true)
    await wrapper.find('[data-test="confirm-ok"]').trigger('click')
    await flushPromises()

    const reloaded = (await repo.listTasks({ includeDone: true })).find((t) => t.id === t2.id)
    expect(reloaded?.done).toBe(false)
    expect(useTimerStore().primaryEntry?.taskId).toBe(t2.id)
    expect(useTimerStore().runningEntries.length).toBe(1)
  })

  it('track-alongside starts a second timer without stopping the first', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const repo = await getRepository()
    const projId = (await repo.listProjects()).find((p) => p.name === 'Website')!.id
    const t2 = await repo.createTask({ projectId: projId, title: 'Second' })
    const t1Id = (await repo.listTasks({ includeDone: true })).find((t) => t.title === 'Build')!.id

    const timer = useTimerStore()
    await timer.start(t1Id, '')
    await timer.startAlongside(t2.id, '')
    expect(timer.runningEntries.length).toBe(2)
    expect(timer.isTaskRunning(t1Id)).toBe(true)
  })

  it('shows track-alongside only while a session runs, never on the running card', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const repo = await getRepository()
    const projId = (await repo.listProjects()).find((p) => p.name === 'Website')!.id
    await repo.createTask({ projectId: projId, title: 'Second' })
    const t1Id = (await repo.listTasks({ includeDone: true })).find((t) => t.title === 'Build')!.id

    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia] } })
    await flushPromises()

    // nothing running → all "+" buttons are visibility:hidden (space preserved, not interactive)
    const allTa = wrapper.findAll('[data-test="track-alongside"]')
    expect(allTa.length).toBeGreaterThan(0)
    expect(allTa.every((b) => (b.element as HTMLElement).style.visibility === 'hidden')).toBe(true)

    // start a session → "+" hidden on the running card, visible on idle cards
    await useTimerStore().start(t1Id, '')
    await flushPromises()

    const cards = wrapper.findAll('[data-test="task-card"]')
    const running = cards.find((c) => c.text().includes('Build'))!
    const idle = cards.find((c) => c.text().includes('Second'))!
    expect(
      (running.find('[data-test="track-alongside"]').element as HTMLElement).style.visibility,
    ).toBe('hidden')
    expect(
      (idle.find('[data-test="track-alongside"]').element as HTMLElement).style.visibility,
    ).not.toBe('hidden')
  })

  it('toggleDone on one task does not stop a parallel running task', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const repo = await getRepository()
    const projId = (await repo.listProjects()).find((p) => p.name === 'Website')!.id
    const t2 = await repo.createTask({ projectId: projId, title: 'Second' })
    const t1Id = (await repo.listTasks({ includeDone: true })).find((t) => t.title === 'Build')!.id

    const timer = useTimerStore()
    await timer.start(t1Id, '')
    await timer.startAlongside(t2.id, '')
    expect(timer.runningEntries.length).toBe(2)

    // mark t1 done — should stop only t1's timer, not t2's
    const wrapper = mountAttached(Tasks, {
      global: { plugins: [pinia], stubs: routerLinkStub },
    })
    await flushPromises()

    // find the done button for t1 (Build) — it's the first task card
    const cards = wrapper.findAll('[data-test="task-card"]')
    const t1Card = cards.find((c) => c.text().includes('Build'))!
    await markDone(t1Card)

    expect(timer.isTaskRunning(t1Id)).toBe(false)
    expect(timer.isTaskRunning(t2.id)).toBe(true)
    expect(timer.runningEntries.length).toBe(1)
  })

  it('italicizes running totals while multiple timers run in parallel', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const repo = await getRepository()
    const projId = (await repo.listProjects()).find((p) => p.name === 'Website')!.id
    const t2 = await repo.createTask({ projectId: projId, title: 'Second' })
    const t1Id = (await repo.listTasks({ includeDone: true })).find((t) => t.title === 'Build')!.id

    const timer = useTimerStore()
    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia] } })
    await flushPromises()

    // one timer -> live but not parallel (no italic)
    await timer.start(t1Id, '')
    await flushPromises()
    const t1Total = () =>
      wrapper
        .findAll('[data-test="task-card"]')
        .find((c) => c.text().includes('Build'))!
        .find('[data-test="task-total"]')
    expect(t1Total().classes()).toContain('live')
    expect(t1Total().classes()).not.toContain('parallel')

    // second timer alongside -> both totals go italic (divided rate)
    await timer.startAlongside(t2.id, '')
    await flushPromises()
    expect(t1Total().classes()).toContain('parallel')
    const t2Total = wrapper
      .findAll('[data-test="task-card"]')
      .find((c) => c.text().includes('Second'))!
      .find('[data-test="task-total"]')
    expect(t2Total.classes()).toContain('parallel')
  })

  it('badges a task created from a Linear issue with its identifier', async () => {
    const repo = await getRepository()
    const p = (await repo.listProjects())[0]
    const linkedTask = await repo.createTaskFromIssue(
      { projectId: p.id, title: 'Fix login' },
      {
        source: 'linear',
        externalId: 'uuid-1',
        identifier: 'ENG-214',
        url: 'https://linear.app/acme/issue/ENG-214',
      },
    )
    // tracked time as well, so the meta group holds both the badge and the date
    const e = await repo.startTimer(linkedTask.id, '', 'test-device')
    await repo.updateEntry(
      e.id,
      {
        startTime: '2026-06-01T08:00:00.000Z',
        endTime: '2026-06-01T09:00:00.000Z',
        note: '',
      },
      { startTime: e.startTime, endTime: e.endTime, note: e.note, taskId: e.taskId },
    )

    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()

    const cards = wrapper.findAll('[data-test="task-card"]')
    const linked = cards.find((c) => c.text().includes('Fix login'))!
    const badge = linked.find('[data-test="task-link-badge"]')
    expect(badge.text()).toContain('ENG-214')
    expect(badge.attributes('href')).toBe('https://linear.app/acme/issue/ENG-214')
    expect(linked.find('[data-test="linear-logo"]').exists()).toBe(true)
    // It rides beside the title in the meta group, never inside the title
    // itself — the title is a single ellipsised line and must stay one.
    const meta = linked.find('[data-test="task-meta"]')
    expect(meta.find('[data-test="task-link-badge"]').exists()).toBe(true)
    expect(linked.find('[data-test="task-title"]').element.contains(badge.element)).toBe(false)
    // the badge is the only thing on the meta line of an untagged task
    const inMeta = [...meta.element.children].map((el) => el.getAttribute('data-test'))
    expect(inMeta).toEqual(['task-link-badge'])

    // a hand-made task carries no badge, and with nothing else to show has no
    // tag line at all: its title sits in the middle of the card
    const plain = cards.find((c) => c.text().includes('Build'))!
    expect(plain.find('[data-test="task-link-badge"]').exists()).toBe(false)
    expect(plain.find('[data-test="task-meta"]').exists()).toBe(false)
  })

  it('shows total tracked time on a task card', async () => {
    const repo = await getRepository()
    const all = await repo.listTasks({ includeDone: true })
    const buildId = all.find((t) => t.title === 'Build')!.id
    const e = await repo.startTimer(buildId, '', 'test-device')
    await repo.updateEntry(
      e.id,
      {
        startTime: '2026-06-01T08:00:00.000Z',
        endTime: '2026-06-01T09:00:00.000Z',
        note: '',
      },
      { startTime: e.startTime, endTime: e.endTime, note: e.note, taskId: e.taskId },
    )

    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()
    expect(wrapper.find('[data-test="task-total"]').text()).toContain('1h')
  })

  it('keeps the duration in its own element, so the hover tint hugs it', async () => {
    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()

    // the button is a fixed-width column that also reserves room for the live
    // dot; the tint is painted on this inner span so it never spans the column
    const total = wrapper.find('[data-test="task-total"]')
    const value = total.find('.total-val')
    expect(value.exists()).toBe(true)
    expect(value.text()).toMatch(/^(\d+h )?\d+[hms]$/)
    expect(total.find('.live-dot').exists()).toBe(true)
    // the dot is a sibling of the value, never inside the tinted element
    expect(value.find('.live-dot').exists()).toBe(false)
  })

  it('shows the running task total in the same compact format, live', async () => {
    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()
    await wrapper.find('[data-test="start"]').trigger('click')
    await flushPromises()
    // running keeps the stopped format (e.g. "0m", "45s", "7m", "1h 30m")
    // so the value barely changes when the timer starts
    expect(wrapper.find('[data-test="task-total"]').text()).toMatch(/^(\d+h )?\d+[hms]$/)
    // and marks itself live with a pulsing dot (the dot is always in the DOM to
    // reserve space; when running it is visible — i.e. not the hidden variant)
    const dot = wrapper.find('[data-test="task-total"] .live-dot')
    expect(dot.exists()).toBe(true)
    expect(dot.classes()).not.toContain('is-hidden')
  })

  it('disables editing the time while the task timer is running', async () => {
    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()

    // not running -> time is an editable button
    expect(wrapper.find('[data-test="task-total"]').attributes('disabled')).toBeUndefined()

    await wrapper.find('[data-test="start"]').trigger('click')
    await flushPromises()
    // running -> time button is disabled, so the edit-time modal can't be opened
    expect(wrapper.find('[data-test="task-total"]').attributes('disabled')).toBeDefined()
    await wrapper.find('[data-test="task-total"]').trigger('click')
    expect(wrapper.find('[data-test="edit-time-modal"]').exists()).toBe(false)
  })

  it('reorders tasks via drag and drop', async () => {
    const repo = await getRepository()
    const all = await repo.listTasks({ includeDone: true })
    const projectId = all.find((t) => t.title === 'Build')!.projectId
    await repo.createTask({ projectId, title: 'Second' }) // new tasks land on top: Second, Build

    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()
    let titles = wrapper.findAll('[data-test="task-title"]').map((w) => w.text())
    expect(titles).toEqual(['Second', 'Build'])

    const cards = wrapper.findAll('[data-test="task-card"]')
    await cards[1].trigger('dragstart') // grab "Build"
    await cards[0].trigger('drop') // drop onto "Second" -> Build before Second
    await flushPromises()

    titles = wrapper.findAll('[data-test="task-title"]').map((w) => w.text())
    expect(titles).toEqual(['Build', 'Second'])
  })

  it('groups a task by dropping it onto another', async () => {
    const repo = await getRepository()
    const all = await repo.listTasks({ includeDone: true })
    const projectId = all.find((t) => t.title === 'Build')!.projectId
    await repo.createTask({ projectId, title: 'Second' }) // new tasks land on top

    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()

    const cards = wrapper.findAll('[data-test="task-card"]')
    await cards[1].trigger('dragstart') // grab "Build"
    // the middle band of a card nests into its group; jsdom measures height 0,
    // so a clientY strictly between 1/3 and 2/3 selects the group zone
    await cards[0].trigger('dragover', { clientY: 0.5 }) // hover "Second"
    await cards[0].trigger('drop')
    await flushPromises()

    const tasks = await repo.listTasks({ includeDone: true })
    const second = tasks.find((t) => t.title === 'Second')!
    expect(second.parentId).toBeNull()
    expect(tasks.find((t) => t.title === 'Build')!.parentId).toBe(second.id)
    // the group keeps its parent-first order, child rendered indented
    expect(wrapper.findAll('[data-test="task-title"]').map((w) => w.text())).toEqual([
      'Second',
      'Build',
    ])
    // one level in: the card indents by one lane, so its play sits under the head's
    const rendered = wrapper.findAll('[data-test="task-card"]')
    expect(rendered[0].attributes('style')).toContain('--depth: 0')
    expect(rendered[1].attributes('style')).toContain('--depth: 1')
  })

  it('removes a task from its group via the card button', async () => {
    const repo = await getRepository()
    const all = await repo.listTasks({ includeDone: true })
    const projectId = all.find((t) => t.title === 'Build')!.projectId
    const second = await repo.createTask({ projectId, title: 'Second' })
    const build = all.find((t) => t.title === 'Build')!
    await repo.updateTask({ ...build, parentId: second.id }, build)

    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()

    await wrapper.find('[data-test="ungroup"]').trigger('click')
    await flushPromises()

    const ungrouped = (await repo.listTasks({ includeDone: true })).find(
      (t) => t.title === 'Build',
    )!
    expect(ungrouped.parentId).toBeNull()
    expect(wrapper.find('[data-test="ungroup"]').exists()).toBe(false)
  })

  it('folds a group away with the chip on its head, and back', async () => {
    const repo = await getRepository()
    const all = await repo.listTasks({ includeDone: true })
    const projectId = all.find((t) => t.title === 'Build')!.projectId
    const second = await repo.createTask({ projectId, title: 'Second' })
    const build = all.find((t) => t.title === 'Build')!
    await repo.updateTask({ ...build, parentId: second.id }, build)

    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()

    // only the group head carries the chip, which counts its children
    expect(wrapper.findAll('[data-test="collapse-group"]')).toHaveLength(1)
    expect(wrapper.find('[data-test="collapse-group"]').text()).toBe('1')
    // it hangs on the card's bottom border: a child of the card itself, outside
    // the row that clips the card's contents
    const chip = wrapper.find('[data-test="collapse-group"]').element
    expect(chip.parentElement?.matches('[data-test="task-card"]')).toBe(true)
    expect(chip.closest('.card-row')).toBeNull()

    await wrapper.find('[data-test="collapse-group"]').trigger('click')
    await flushPromises()
    // folding hides the child, keeps the head
    expect(wrapper.findAll('[data-test="task-title"]').map((w) => w.text())).toEqual(['Second'])

    await wrapper.find('[data-test="collapse-group"]').trigger('click')
    await flushPromises()
    // unfolding brings the group back in head-first order
    expect(wrapper.findAll('[data-test="task-title"]').map((w) => w.text())).toEqual([
      'Second',
      'Build',
    ])
  })

  it('keeps a done group head in its place, crossed out, until its last sub-task is done', async () => {
    const repo = await getRepository()
    const all = await repo.listTasks({ includeDone: true })
    const projectId = all.find((t) => t.title === 'Build')!.projectId
    const head = await repo.createTask({ projectId, title: 'Head' })
    const build = all.find((t) => t.title === 'Build')!
    await repo.updateTask({ ...build, parentId: head.id }, build)

    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()
    const openTitles = () =>
      wrapper.findAll('ul.cards:not(.done-list) [data-test="task-title"]').map((w) => w.text())
    const card = (title: string) =>
      wrapper
        .findAll('ul.cards:not(.done-list) [data-test="task-card"]')
        .find((w) => w.find('[data-test="task-title"]').text() === title)!

    // ticking the head: it stays at the top of its group, done, and its
    // sub-task stays under it
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      await card('Head').find('[data-test="done"]').trigger('click')
      // told at once after the hold: a head that stays does not fold shut
      await vi.advanceTimersByTimeAsync(DONE_HOLD_MS)
    } finally {
      vi.useRealTimers()
    }
    await flushPromises()
    expect(openTitles()).toEqual(['Head', 'Build'])
    expect(card('Head').classes()).toContain('done')
    expect(card('Build').attributes('style')).toContain('--depth: 1')
    // and it is in the done list as well
    expect(wrapper.find('.fold-count').text()).toBe('1')

    // the last sub-task done: the head goes with it
    await markDone(card('Build'))
    expect(openTitles()).not.toContain('Head')
    expect(openTitles()).not.toContain('Build')
    expect(wrapper.find('.fold-count').text()).toBe('2')
  })

  it('draws a group as a tree, from the head down into each sub-task', async () => {
    const repo = await getRepository()
    const all = await repo.listTasks({ includeDone: true })
    const build = all.find((t) => t.title === 'Build')!
    const projectId = build.projectId
    // Head ─┬ Alpha ─ Beta     (a new task sorts above an older one)
    //       └ Build
    const head = await repo.createTask({ projectId, title: 'Head' })
    await repo.updateTask({ ...build, parentId: head.id }, build)
    const alpha = await repo.createTask({ projectId, title: 'Alpha' })
    await repo.updateTask({ ...alpha, parentId: head.id }, alpha)
    const beta = await repo.createTask({ projectId, title: 'Beta' })
    await repo.updateTask({ ...beta, parentId: alpha.id }, beta)

    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()

    const lines = () =>
      Object.fromEntries(
        wrapper.findAll('[data-test="task-card"]').map((card) => [
          card.find('[data-test="task-title"]').text(),
          {
            stem: card.find('[data-test="tree-stem"]').exists(),
            tee: card.find('[data-test="tree-tee"]').exists(),
            elbow: card.find('.elbow').exists(),
            passing:
              card.findAll('.pass').length - (card.find('[data-test="tree-tee"]').exists() ? 1 : 0),
          },
        ]),
      )
    const order = wrapper.findAll('[data-test="task-title"]').map((w) => w.text())
    expect(order).toEqual(['Head', 'Alpha', 'Beta', 'Build'])
    expect(lines()).toEqual({
      // the line starts under the head's start-all lane…
      Head: { stem: true, tee: false, elbow: false, passing: 0 },
      // …branches into Alpha and goes on, since Build follows; Alpha opens its own
      Alpha: { stem: true, tee: true, elbow: true, passing: 0 },
      // Beta ends Alpha's line, and Head's passes beside it on its way to Build…
      Beta: { stem: false, tee: false, elbow: true, passing: 1 },
      // …where it ends
      Build: { stem: false, tee: false, elbow: true, passing: 0 },
    })
    expect(wrapper.findAll('.elbow.last')).toHaveLength(2) // Beta's and Build's └

    // a folded head has nothing hanging from it
    await wrapper.findAll('[data-test="collapse-group"]')[0].trigger('click')
    await flushPromises()
    expect(lines()).toEqual({ Head: { stem: false, tee: false, elbow: false, passing: 0 } })
  })

  it("starts every task in a group from the head's group lane, then stops them", async () => {
    const repo = await getRepository()
    const all = await repo.listTasks({ includeDone: true })
    const projectId = all.find((t) => t.title === 'Build')!.projectId
    const second = await repo.createTask({ projectId, title: 'Second' })
    const build = all.find((t) => t.title === 'Build')!
    await repo.updateTask({ ...build, parentId: second.id }, build)

    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()

    // only the group head has the lane; its own play stays beside it
    expect(wrapper.findAll('[data-test="start-group"]')).toHaveLength(1)
    await wrapper.find('[data-test="start-group"]').trigger('click')
    await flushPromises()

    const timer = useTimerStore()
    expect(timer.runningEntries.map((e) => e.taskId).sort()).toEqual([build.id, second.id].sort())
    expect(wrapper.findAll('.task.running')).toHaveLength(2)
    expect(wrapper.find('[data-test="stop-group"] .disc').exists()).toBe(true)

    await wrapper.find('[data-test="stop-group"]').trigger('click')
    await flushPromises()
    expect(timer.runningEntries).toHaveLength(0)
  })

  it('joins an existing group when dropped onto a grouped card (one level only)', async () => {
    const repo = await getRepository()
    const all = await repo.listTasks({ includeDone: true })
    const projectId = all.find((t) => t.title === 'Build')!.projectId
    const second = await repo.createTask({ projectId, title: 'Second' })
    const build = all.find((t) => t.title === 'Build')!
    await repo.updateTask({ ...build, parentId: second.id }, build)
    await repo.createTask({ projectId, title: 'Third' })

    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()
    // rows: Third (top level), Second (group head), Build (nested)
    const cards = wrapper.findAll('[data-test="task-card"]')
    await cards[0].trigger('dragstart') // grab "Third"
    await cards[1].trigger('dragover', { clientY: 0.5 }) // hover "Second"
    await cards[1].trigger('drop')
    await flushPromises()

    const tasks = await repo.listTasks({ includeDone: true })
    // Third joined Second's group — the grouped card resolved to its root
    expect(tasks.find((t) => t.title === 'Third')!.parentId).toBe(second.id)
    expect(wrapper.findAll('[data-test="task-title"]').map((w) => w.text())).toEqual([
      'Second',
      'Build',
      'Third',
    ])
  })

  it('dissolves a dropped group into the target group instead of nesting deeper', async () => {
    const repo = await getRepository()
    const all = await repo.listTasks({ includeDone: true })
    const projectId = all.find((t) => t.title === 'Build')!.projectId
    const build = all.find((t) => t.title === 'Build')!
    const second = await repo.createTask({ projectId, title: 'Second' })
    await repo.updateTask({ ...build, parentId: second.id }, build) // Second's group: [Build]
    await repo.createTask({ projectId, title: 'Third' })

    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()
    // rows: Third (top level), Second (group head with Build nested)
    const cards = wrapper.findAll('[data-test="task-card"]')
    await cards[1].trigger('dragstart') // grab the whole "Second" group head
    await cards[0].trigger('dragover', { clientY: 0.5 }) // hover "Third"
    await cards[0].trigger('drop')
    await flushPromises()

    const tasks = await repo.listTasks({ includeDone: true })
    const third = tasks.find((t) => t.title === 'Third')!
    // the group flattened into Third's group — no depth-2 chain Second > Build
    expect(tasks.find((t) => t.title === 'Second')!.parentId).toBe(third.id)
    expect(tasks.find((t) => t.title === 'Build')!.parentId).toBe(third.id)
    expect(tasks.find((t) => t.title === 'Build')!.parentId).not.toBe(second.id)
  })

  it('scopes the task list to the selected client', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const repo = await getRepository()
    const beta = await repo.createClient({ name: 'Beta', color: '#00ff00', workspaceId: 'w1' })
    const pb = await repo.createProject({
      name: 'Beta Site',
      color: '#222222',
      clientId: beta.id,
      workspaceId: 'w1',
    })
    await repo.createTask({ projectId: pb.id, title: 'Beta Task' })

    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia] } })
    await flushPromises()
    // auto-selects the first client (Acme) -> shows Build, not Beta's task
    expect(wrapper.text()).toContain('Build')
    expect(wrapper.text()).not.toContain('Beta Task')

    setActivePinia(pinia) // ensure pinia context is stable before calling store
    useViewStore().selectClient(beta.id)
    await flushPromises()
    expect(wrapper.text()).toContain('Beta Task')
    expect(wrapper.text()).not.toContain('Build')
  })

  it('adds a task directly from an empty project group', async () => {
    const repo = await getRepository()
    const cust = (await repo.listClients())[0]
    await repo.createProject({
      name: 'Empty',
      color: '#123456',
      clientId: cust.id,
      workspaceId: 'w1',
    })

    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()

    const btn = wrapper.find('[data-test="empty-add-task"]')
    expect(btn.exists()).toBe(true)
    await btn.trigger('click')
    expect(wrapper.find('[data-test="task-title-input"]').exists()).toBe(true)
    await wrapper.find('[data-test="task-title-input"]').setValue('First task')
    await wrapper.find('[data-test="task-create"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('First task')
  })

  it('adds a task to a client that has no project, and lists it right there', async () => {
    const repo = await getRepository()
    for (const p of await repo.listProjects()) await repo.archiveProject(p.id)

    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()

    expect(wrapper.find('[data-test="empty-add-project"]').exists()).toBe(true)
    await wrapper.find('[data-test="empty-add-task"]').trigger('click')
    expect(wrapper.find('[data-test="task-project"]').text()).toContain('No project')
    await wrapper.find('[data-test="task-title-input"]').setValue('Call back')
    await wrapper.find('[data-test="task-create"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Call back')
    // alone, the no-project tasks are nothing to choose between: no pills
    expect(wrapper.findAll('.tab').map((t) => t.text())).toEqual([])
  })

  it('lists the tasks without a project first, as "No project", beside real projects', async () => {
    const repo = await getRepository()
    const acme = (await repo.listClients())[0]
    const own = await repo.ensureDefaultProject({
      clientId: acme.id,
      name: 'Ohne Projekt',
    })
    await repo.createTask({ projectId: own.id, title: 'Loose end' })

    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()

    expect(wrapper.findAll('.tab').map((t) => t.text())).toEqual(['No project', 'Website'])
    expect(wrapper.findAll('.group-head h2').map((h) => h.text())).toEqual([
      'No project',
      'Website',
    ])
    // its name is not the user's to edit
    await wrapper.findAll('.tab')[0].trigger('click')
    expect(wrapper.find(`[data-test="project-menu-${own.id}"]`).exists()).toBe(false)
  })

  it('shows the client’s notes in place of its tasks under "Notes", never both', async () => {
    const repo = await getRepository()
    const acme = (await repo.listClients())[0]
    const own = await repo.ensureDefaultProject({ clientId: acme.id, name: 'No project' })
    await repo.createTask({ projectId: own.id, title: 'Loose end' })

    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()
    expect(wrapper.text()).toContain('Loose end')
    expect(wrapper.find('[data-test="notes-section"]').exists()).toBe(false)

    await wrapper.get('[data-test="tab-notes"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="notes-section"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('Loose end')

    await wrapper.get('[data-test="tab-tasks"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Loose end')
    expect(wrapper.find('[data-test="notes-section"]').exists()).toBe(false)
  })

  it('goes back to all once "No project" is picked and its last neighbour is archived', async () => {
    const repo = await getRepository()
    const acme = (await repo.listClients())[0]
    const own = await repo.ensureDefaultProject({ clientId: acme.id, name: 'No project' })
    await repo.createTask({ projectId: own.id, title: 'Loose end' })
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia] } })
    await flushPromises()

    useViewStore().selectProject(own.id)
    const website = useProjectsStore().items.find((p) => p.name === 'Website')!
    await useProjectsStore().archive(website.id)
    await flushPromises()

    expect(useViewStore().selectedProjectId).toBe('all')
    expect(wrapper.text()).toContain('Loose end')
  })

  it('creates a project via the Add Project button and selects it', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia] } })
    await flushPromises()

    await wrapper.find('[data-test="add-project"]').trigger('click')
    expect(wrapper.find('[data-test="project-name-input"]').exists()).toBe(true)
    await wrapper.find('[data-test="project-name-input"]').setValue('Marketing')
    await wrapper.find('[data-test="project-create"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Marketing')
    expect(wrapper.find('[data-test="project-name-input"]').exists()).toBe(false)
  })

  it("renames a project from its heading's menu", async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const repo = await getRepository()
    const projId = (await repo.listProjects()).find((p) => p.name === 'Website')!.id

    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia] } })
    await flushPromises()

    await wrapper.find(`.group-head [data-test="project-menu-${projId}"]`).trigger('click')
    await settle()
    await page().get('[data-test="project-menu-rename"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-test="project-name-input"]').setValue('Website v2')
    await wrapper.find('[data-test="project-create"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Website v2')
  })

  it('sections open tasks under last-worked headings, the never-worked ones last', async () => {
    const repo = await getRepository()
    const buildId = (await repo.listTasks({ includeDone: true })).find(
      (t) => t.title === 'Build',
    )!.id
    const projectId = (await repo.listTasks({ includeDone: true }))[0].projectId
    await repo.createTask({ projectId, title: 'Fresh' }) // never worked; lands on top by order
    // "Build" was worked three calendar days ago (deterministic regardless of the run date)
    const e = await repo.startTimer(buildId, '', 'test-device')
    const n = new Date()
    const start = new Date(n.getFullYear(), n.getMonth(), n.getDate() - 3, 12, 0, 0)
    const end = new Date(start.getTime() + 3_600_000)
    await repo.updateEntry(
      e.id,
      {
        startTime: start.toISOString(),
        endTime: end.toISOString(),
        note: '',
      },
      { startTime: e.startTime, endTime: e.endTime, note: e.note, taskId: e.taskId },
    )

    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()

    // the fresh task leads under "Not started yet"; the worked one follows under its date
    const heads = wrapper.findAll('[data-test="open-date-sep"]').map((w) => w.text())
    expect(heads).toEqual(['Not started yet', 'This week'])
    const titles = wrapper.findAll('[data-test="task-title"]').map((w) => w.text())
    expect(titles).toEqual(['Fresh', 'Build'])
    // the card itself carries no date chip
    expect(wrapper.find('[data-test="last-worked"]').exists()).toBe(false)
  })

  it('renders no heading when every open task falls under the same one', async () => {
    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()
    expect(wrapper.findAll('[data-test="task-card"]')).toHaveLength(1)
    expect(wrapper.find('[data-test="open-date-sep"]').exists()).toBe(false)
  })

  it("renders a selected loose (client-less) project's tasks, scoped separately from clients", async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const repo = await getRepository()
    const loose = await repo.createProject({
      name: 'Freelance',
      color: '#3300ff',
      clientId: null,
      workspaceId: 'w1',
    })
    await repo.createTask({ projectId: loose.id, title: 'Loose Task' })

    // select the loose project before mounting, the way the sidebar does before routing here
    useViewStore().selectLooseProject(loose.id)
    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia] } })
    await flushPromises()

    expect(wrapper.text()).toContain('Loose Task')
    expect(wrapper.text()).not.toContain('Build') // the client-scoped task stays out of view
    expect(wrapper.text()).toContain('Freelance')
    expect(wrapper.find('[data-test="client-menu"]').exists()).toBe(false)
    expect(wrapper.find(`.scopebar [data-test="project-menu-${loose.id}"]`).exists()).toBe(true)
    // the header names the project: the list repeats no heading for it
    expect(wrapper.find('.group-head').exists()).toBe(false)
    expect(wrapper.find('[data-test="add-project"]').exists()).toBe(false)
  })

  it("opens a project's reports from its Reports button, for a project without a client", async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<div />' } },
        { path: '/reports', component: { template: '<div />' } },
      ],
    })
    const repo = await getRepository()
    const loose = await repo.createProject({
      name: 'Freelance',
      color: '#3300ff',
      clientId: null,
      workspaceId: 'w1',
    })
    useViewStore().selectLooseProject(loose.id)
    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia, router] } })
    await router.isReady()
    await flushPromises()

    await wrapper.find('[data-test="scope-reports"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe('/reports')
    expect(router.currentRoute.value.query).toEqual({ project: loose.id })
  })

  it('renders a loose project selected while already on / (created after mount, no remount)', async () => {
    // The sidebar "+project" flow when the app is already on `/`:
    // router.push('/') is a no-op, so this page never remounts and
    // `projects.loadAll()` (which fills `lookup`) never runs again. The loose
    // project must still resolve via the store's `items`, which
    // `projectsStore.create()` refreshes.
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia] } })
    await flushPromises()

    // create and select the loose project through the store, as App.vue's
    // sidebar does, after the page has mounted
    const projectsStore = useProjectsStore()
    const created = await projectsStore.create({
      name: 'Freelance',
      color: '#3300ff',
      clientId: null,
      workspaceId: 'w1',
    })

    useViewStore().selectLooseProject(created.id)
    await flushPromises()

    // the scopebar must show the newly created loose project's name and its
    // edit affordance, proving `looseProject`/`scopedProjects` resolved it from
    // `items` rather than the stale `lookup`
    expect(wrapper.find(`.scopebar [data-test^="project-menu-"]`).exists()).toBe(true)
    expect(wrapper.text()).toContain('Freelance')
  })

  it('creates a task on the selected loose project', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    const repo = await getRepository()
    const loose = await repo.createProject({
      name: 'Freelance',
      color: '#3300ff',
      clientId: null,
      workspaceId: 'w1',
    })

    useViewStore().selectLooseProject(loose.id)
    const wrapper = mountAttached(Tasks, { global: { plugins: [pinia] } })
    await flushPromises()

    await wrapper.find('[data-test="empty-add-task"]').trigger('click')
    await wrapper.find('[data-test="task-title-input"]').setValue('Loose new task')
    await wrapper.find('[data-test="task-create"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('Loose new task')
  })

  it('renames a task in place', async () => {
    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()

    await wrapper.find('[data-test="rename-task"]').trigger('click')
    const input = wrapper.find('[data-test="edit-title"]')
    expect(input.exists()).toBe(true)
    await input.setValue('Build v2')
    await input.trigger('keydown.enter')
    await flushPromises()

    expect(wrapper.text()).toContain('Build v2')
    expect(wrapper.find('[data-test="edit-title"]').exists()).toBe(false)
  })

  // At rest every row is the same fixed height, so a long title is truncated and
  // read in full from the tooltip. Editing is the exception: the editor wraps to
  // fit the whole name, and the row lends it the height (via --grow, animated).
  it('shows a long title truncated with the full text in the tooltip, and edits it in a growing editor', async () => {
    const repo = await getRepository()
    const p = (await repo.listProjects())[0]
    const long = 'Rework the invoicing export so it survives a mid-month rate change'
    await repo.createTask({ projectId: p.id, title: long })

    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()

    const title = wrapper.findAll('[data-test="task-title"]').find((w) => w.text() === long)!
    expect(title.exists()).toBe(true)
    expect(title.attributes('title')).toBe(long)

    await title.element.parentElement!.querySelector('button')!.click()
    await flushPromises()
    const editor = wrapper.find('[data-test="edit-title"]')
    expect(editor.element.tagName).toBe('TEXTAREA')
    expect((editor.element as HTMLTextAreaElement).value).toBe(long)
    // the row drives its own height from a custom property, which is what makes
    // the growth animatable rather than a jump to `height: auto`
    expect(editor.element.closest('[data-test="task-card"]')!.getAttribute('style')).toContain(
      '--grow',
    )
  })

  // A title may span lines (Shift+Enter); the card, one row tall, shows the first
  it('keeps line breaks in a renamed title and shows the first line on the card', async () => {
    const wrapper = mountAttached(Tasks, { global: { plugins: [createPinia()] } })
    await flushPromises()

    await wrapper.find('[data-test="rename-task"]').trigger('click')
    const editor = wrapper.find('[data-test="edit-title"]')
    await editor.setValue('Build\nv2')
    // Shift+Enter is the line break, not the save
    await editor.trigger('keydown', { key: 'Enter', shiftKey: true })
    expect(wrapper.find('[data-test="edit-title"]').exists()).toBe(true)
    await editor.trigger('keydown', { key: 'Enter' })
    await flushPromises()

    const shown = wrapper.find('[data-test="task-title"]')
    expect(shown.text()).toBe('Build')
    expect(shown.attributes('title')).toBe('Build\nv2')
    const repo = await getRepository()
    expect((await repo.listTasks({ includeDone: true }))[0].title).toBe('Build\nv2')
  })

  // A done task whose last session was `monthsBack` months ago. lastWorked comes
  // from entry start times, so an old entry is what makes a task "old".
  async function seedOldDoneTask(title: string, monthsBack: number) {
    const repo = await getRepository()
    const projects = await repo.listProjects()
    const project = projects[0]
    const created = await repo.createTask({ projectId: project.id, title })
    const start = new Date()
    start.setMonth(start.getMonth() - monthsBack)
    const end = new Date(start.getTime() + 60_000)
    await repo.createEntry({
      taskId: created.id,
      startTime: start.toISOString(),
      endTime: end.toISOString(),
      note: '',
    })
    await repo.updateTask({ ...created, done: true }, created)
    return created
  }

  it('hides done tasks older than two months from the inline Done section', async () => {
    await seedOldDoneTask('Ancient', 6)
    await seedOldDoneTask('Recent', 1)

    const wrapper = mountAttached(Tasks, {
      global: { plugins: [createPinia()], stubs: routerLinkStub },
    })
    await flushPromises()

    const doneList = wrapper.find('.done-list')
    expect(doneList.text()).toContain('Recent')
    expect(doneList.text()).not.toContain('Ancient')
  })

  it('counts the hidden tasks in the link through to the Done page', async () => {
    await seedOldDoneTask('Ancient', 6)
    await seedOldDoneTask('Recent', 1)

    const wrapper = mountAttached(Tasks, {
      global: { plugins: [createPinia()], stubs: routerLinkStub },
    })
    await flushPromises()

    const repo = await getRepository()
    const projectId = (await repo.listProjects()).find((p) => p.name === 'Website')!.id

    const link = wrapper.find('[data-test="done-more"]')
    expect(link.exists()).toBe(true)
    expect(link.text()).toContain('1') // one task hidden by the cutoff
    expect(link.attributes('href')).toBe(`/done?project=${projectId}`)
    // the summary count still reports every done task, hidden ones included
    expect(wrapper.find('.fold-count').text()).toBe('2')
  })

  it('offers a plain link when nothing is hidden by the cutoff', async () => {
    await seedOldDoneTask('Recent', 1)

    const wrapper = mountAttached(Tasks, {
      global: { plugins: [createPinia()], stubs: routerLinkStub },
    })
    await flushPromises()

    const repo = await getRepository()
    const projectId = (await repo.listProjects()).find((p) => p.name === 'Website')!.id

    const link = wrapper.find('[data-test="done-more"]')
    expect(link.text()).toContain('All done tasks')
    expect(link.attributes('href')).toBe(`/done?project=${projectId}`)
  })

  describe('Done section header button', () => {
    // this button sits beside the section's fold button, and needs a real
    // router to push to
    async function mountWithRouter() {
      const pinia = createPinia()
      setActivePinia(pinia)
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [
          { path: '/', component: { template: '<div />' } },
          { path: '/done', component: { template: '<div />' } },
        ],
      })
      await router.push('/')
      await router.isReady()
      const wrapper = mountAttached(Tasks, { global: { plugins: [pinia, router] } })
      await flushPromises()
      return { wrapper, router }
    }

    it('renders in the header row alongside the footer link', async () => {
      await seedOldDoneTask('Recent', 1)
      const { wrapper } = await mountWithRouter()

      const button = wrapper.find('[data-test="done-open-page"]')
      expect(button.exists()).toBe(true)
      // it belongs to the always-visible header row, not the collapsible body
      expect(wrapper.find('.done-summary [data-test="done-open-page"]').exists()).toBe(true)
      // ...but sits outside the "Done" pill, at the end of the row
      expect(wrapper.find('.done-pill [data-test="done-open-page"]').exists()).toBe(false)
      expect(wrapper.find('.done-summary > :last-child').classes()).toContain('done-open')
      // the footer link is kept, not replaced
      expect(wrapper.find('[data-test="done-more"]').exists()).toBe(true)
    })

    it('navigates to the Done page for its project', async () => {
      await seedOldDoneTask('Recent', 1)
      const { wrapper, router } = await mountWithRouter()

      const repo = await getRepository()
      const projectId = (await repo.listProjects()).find((p) => p.name === 'Website')!.id

      await wrapper.find('[data-test="done-open-page"]').trigger('click')
      await flushPromises()

      expect(router.currentRoute.value.path).toBe('/done')
      expect(router.currentRoute.value.query.project).toBe(projectId)
    })

    it('opens the Done page without folding the section open', async () => {
      await seedOldDoneTask('Recent', 1)
      const { wrapper } = await mountWithRouter()

      await wrapper.find('[data-test="done-open-page"]').trigger('click')
      await flushPromises()

      expect(wrapper.get('[data-test="done-toggle"]').attributes('aria-expanded')).toBe('false')
    })
  })

  describe('open-task filter', () => {
    // one more open task to narrow to, and a done one whose title matches the
    // same query — it must never be a hit, because the filter is about open work
    async function seedForFilter() {
      const repo = await getRepository()
      const p = (await repo.listProjects())[0]
      await repo.createTask({ projectId: p.id, title: 'Fix login' })
      const done = await repo.createTask({ projectId: p.id, title: 'Fix logout' })
      await repo.updateTask({ ...done, done: true }, done)
    }

    const titlesOf = (w: ReturnType<typeof mount>) =>
      w.findAll('[data-test="task-title"]').map((t) => t.text())

    async function mountFiltered() {
      await seedForFilter()
      const pinia = createPinia()
      setActivePinia(pinia)
      const wrapper = mountAttached(Tasks, { global: { plugins: [pinia], stubs: routerLinkStub } })
      await flushPromises()
      return wrapper
    }

    it('opens a field from the search icon and narrows the open tasks', async () => {
      const wrapper = await mountFiltered()
      expect(wrapper.find('[data-test="task-filter-input"]').exists()).toBe(false)

      await wrapper.find('[data-test="task-filter-open"]').trigger('click')
      await flushPromises()

      const input = wrapper.find('[data-test="task-filter-input"]')
      expect(input.exists()).toBe(true)

      await input.setValue('FIX') // case-insensitive
      await flushPromises()
      expect(titlesOf(wrapper)).toEqual(['Fix login'])
    })

    it('finds an open task by the identifier of its linked issue', async () => {
      const repo = await getRepository()
      const p = (await repo.listProjects())[0]
      await repo.createTaskFromIssue(
        { projectId: p.id, title: 'Rotate keys' },
        {
          source: 'linear',
          externalId: 'uuid-1',
          identifier: 'ENG-214',
          url: 'https://linear.app/acme/issue/ENG-214',
        },
      )
      const wrapper = await mountFiltered()

      await wrapper.find('[data-test="task-filter-open"]').trigger('click')
      await wrapper.find('[data-test="task-filter-input"]').setValue('eng-214')
      await flushPromises()
      expect(titlesOf(wrapper)).toEqual(['Rotate keys'])
    })

    it('leaves the done tasks out of its scope', async () => {
      const wrapper = await mountFiltered()
      // the done task is on screen (collapsed) and its title matches the query
      expect(titlesOf(wrapper)).toContain('Fix logout')
      expect(wrapper.find('[data-test="done-section"]').exists()).toBe(true)

      await wrapper.find('[data-test="task-filter-open"]').trigger('click')
      await wrapper.find('[data-test="task-filter-input"]').setValue('fix')
      await flushPromises()

      // matched by title, but done — so neither it nor the section holding it shows
      expect(titlesOf(wrapper)).not.toContain('Fix logout')
      expect(wrapper.find('[data-test="done-section"]').exists()).toBe(false)
    })

    it('says so when nothing matches, quoting what was typed', async () => {
      const wrapper = await mountFiltered()
      await wrapper.find('[data-test="task-filter-open"]').trigger('click')
      await wrapper.find('[data-test="task-filter-input"]').setValue('nothing here')
      await flushPromises()

      const empty = wrapper.find('[data-test="task-filter-empty"]')
      expect(empty.exists()).toBe(true)
      expect(empty.text()).toContain('nothing here')
      expect(titlesOf(wrapper)).toEqual([])
    })

    it('restores every task when the field is closed', async () => {
      const wrapper = await mountFiltered()
      // newest first: createTask puts each new task above its siblings
      const before = titlesOf(wrapper)
      expect(before).toEqual(['Fix login', 'Build', 'Fix logout'])

      await wrapper.find('[data-test="task-filter-open"]').trigger('click')
      await wrapper.find('[data-test="task-filter-input"]').setValue('fix')
      await flushPromises()
      expect(titlesOf(wrapper)).toEqual(['Fix login'])

      await wrapper.find('[data-test="task-filter-close"]').trigger('click')
      await flushPromises()

      expect(wrapper.find('[data-test="task-filter-input"]').exists()).toBe(false)
      // every task back, and in the order it had before the filter ran
      expect(titlesOf(wrapper)).toEqual(before)
    })

    it('collapses back to the pill when an empty field loses focus', async () => {
      const wrapper = await mountFiltered()
      await wrapper.find('[data-test="task-filter-open"]').trigger('click')
      await flushPromises()

      await wrapper.find('[data-test="task-filter-input"]').trigger('blur')
      await flushPromises()
      expect(wrapper.find('[data-test="task-filter-input"]').exists()).toBe(false)
    })

    it('stays open on blur while a query is narrowing the list', async () => {
      const wrapper = await mountFiltered()
      await wrapper.find('[data-test="task-filter-open"]').trigger('click')
      const input = wrapper.find('[data-test="task-filter-input"]')
      await input.setValue('fix')
      await input.trigger('blur')
      await flushPromises()

      // the field explains why 'Build' is missing — collapsing it would not
      expect(wrapper.find('[data-test="task-filter-input"]').exists()).toBe(true)
      expect(titlesOf(wrapper)).toEqual(['Fix login'])
    })

    it('drops the filter when the scope changes, so no work stays hidden', async () => {
      const wrapper = await mountFiltered()
      await wrapper.find('[data-test="task-filter-open"]').trigger('click')
      await wrapper.find('[data-test="task-filter-input"]').setValue('fix')
      await flushPromises()
      expect(titlesOf(wrapper)).toEqual(['Fix login'])

      useViewStore().selectProject(useProjectsStore().items[0].id)
      await flushPromises()

      expect(wrapper.find('[data-test="task-filter-input"]').exists()).toBe(false)
      expect(titlesOf(wrapper)).toContain('Build')
    })
  })
})
