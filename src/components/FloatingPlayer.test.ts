import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, enableAutoUnmount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useDeviceStore } from '@/stores/device'
import { useProjectsStore } from '@/stores/projects'
import { useSettingsStore } from '@/stores/settings'
import FloatingPlayer from './FloatingPlayer.vue'
import { mountAttached, pressEscape, pressTab, settle } from '@/components/ui/dialogTesting'

// The sheet is a dialog: one left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

const router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/dashboard', component: { template: '<div />' } },
  ],
})

let pinia: ReturnType<typeof createPinia>
let alpha: string
let clientId: string

async function mountIt() {
  const wrapper = mountAttached(FloatingPlayer, { global: { plugins: [pinia, router] } })
  // what the app has loaded before this bar ever shows
  await Promise.all([useTasksStore().loadAll(), useProjectsStore().load(), useDeviceStore().load()])
  await flushPromises()
  return wrapper
}

/** The name a screen reader announces for a dialog: its title's text. */
function nameOf(el: Element): string | undefined {
  return document.getElementById(el.getAttribute('aria-labelledby') ?? '')?.textContent?.trim()
}

describe('FloatingPlayer', () => {
  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    localStorage.clear()
    const repo = await getRepository()
    const client = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
    clientId = client.id
    const p = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId,
      workspaceId: 'w1',
    })
    alpha = (await repo.createTask({ projectId: p.id, title: 'Alpha' })).id
  })
  afterEach(async () => {
    setActivePinia(pinia)
    const timer = useTimerStore()
    if (timer.runningEntries.length > 0) await timer.stopAll()
  })

  it('shows nothing while there is no task to play', async () => {
    const w = await mountIt()
    expect(w.find('[data-test="floating-player"]').exists()).toBe(false)
  })

  it('offers to play the last task, and starts it', async () => {
    useTimerStore().lastTaskId = alpha
    const w = await mountIt()

    expect(w.find('[data-test="floating-player-name"]').text()).toBe('Alpha')
    await w.find('[data-test="floating-player-toggle"]').trigger('click')
    await flushPromises()

    expect(useTimerStore().runningEntries.map((e) => e.taskId)).toEqual([alpha])
    expect(w.find('[data-test="floating-player"]').classes()).toContain('running')
  })

  it('names its icon buttons by aria-label, with no title', async () => {
    useTimerStore().lastTaskId = alpha
    const w = await mountIt()
    for (const test of ['floating-player-expand', 'floating-player-toggle']) {
      const b = w.get(`[data-test="${test}"]`)
      expect(b.attributes('aria-label')).toBeTruthy()
      expect(b.attributes('title')).toBeUndefined()
    }
  })

  it('carries the coffee cup while breaks are on, as the title bar does', async () => {
    useTimerStore().lastTaskId = alpha
    const w = await mountIt()
    expect(w.find('[data-test="break-button"]').exists()).toBe(false)

    useSettingsStore().breaksEnabled = true
    await flushPromises()

    expect(w.find('[data-test="floating-player"] [data-test="break-button"]').exists()).toBe(true)
  })

  /** Pause, not stop: the bar keeps the task, and the same button resumes it. */
  it('offers to pause the running task, and shows no clock', async () => {
    await useDeviceStore().load()
    await useTimerStore().start(alpha, '')
    const w = await mountIt()

    const toggle = w.find('[data-test="floating-player-toggle"]')
    expect(toggle.attributes('aria-label')).toBe('Pause timer')
    expect(w.find('[data-test="floating-player-pause"]').exists()).toBe(true)
    expect(w.find('.clock').exists()).toBe(false)
  })

  it('pauses the running task, keeping it ready to resume', async () => {
    await useDeviceStore().load()
    await useTimerStore().start(alpha, '')
    const w = await mountIt()

    await w.find('[data-test="floating-player-toggle"]').trigger('click')
    await flushPromises()

    expect(useTimerStore().runningEntries).toHaveLength(0)
    expect(w.find('[data-test="floating-player-name"]').text()).toBe('Alpha')
    expect(w.find('[data-test="floating-player-toggle"]').attributes('aria-label')).toBe(
      'Start timer',
    )
  })

  it('opens the sheet of running timers when its name is tapped', async () => {
    await router.push('/dashboard')
    await useDeviceStore().load()
    await useTimerStore().start(alpha, '')
    const w = await mountIt()

    await w.find('[data-test="floating-player-name"]').trigger('click')
    await flushPromises()

    expect(w.find('[data-test="running-sheet"]').exists()).toBe(true)
    expect(router.currentRoute.value.path).toBe('/dashboard')
  })

  it('shows no dots for a single task', async () => {
    await useDeviceStore().load()
    await useTimerStore().start(alpha, '')
    const w = await mountIt()
    expect(w.find('[data-test="running-dots"]').exists()).toBe(false)
  })

  describe('folding while the page scrolls', () => {
    // a flick down the page: two scroll events, 200 px in 40 ms
    function flick(el: HTMLElement) {
      el.scrollTop = 0
      el.dispatchEvent(new Event('scroll'))
      el.scrollTop = 200
      el.dispatchEvent(new Event('scroll'))
    }
    let page: HTMLElement
    beforeEach(() => {
      useTimerStore().lastTaskId = alpha
      page = document.createElement('div')
      page.className = 'page-scroll'
      document.body.appendChild(page)
    })
    afterEach(() => page.remove())

    it('folds to the play button and an expand arrow, and the arrow unfolds it', async () => {
      const w = await mountIt()
      const bar = w.find('[data-test="floating-player"]')
      const expand = w.find('[data-test="floating-player-expand"]')
      expect(bar.classes()).not.toContain('folded')
      expect(expand.attributes('tabindex')).toBe('-1')
      expect(w.find('.rest').attributes('inert')).toBeUndefined()

      flick(page)
      await flushPromises()
      expect(bar.classes()).toContain('folded')
      expect(expand.attributes('tabindex')).toBeUndefined()
      expect(w.find('.rest').attributes('inert')).toBeDefined()
      // the play button still plays, folded
      await w.find('[data-test="floating-player-toggle"]').trigger('click')
      await flushPromises()
      expect(useTimerStore().runningEntries.map((e) => e.taskId)).toEqual([alpha])

      await expand.trigger('click')
      await flushPromises()
      expect(bar.classes()).not.toContain('folded')
      expect(w.find('.rest').attributes('inert')).toBeUndefined()
    })

    it('unfolds when the page is scrolled back to the top', async () => {
      const w = await mountIt()
      flick(page)
      await flushPromises()
      expect(w.find('[data-test="floating-player"]').classes()).toContain('folded')

      page.scrollTop = 0
      page.dispatchEvent(new Event('scroll'))
      await flushPromises()
      expect(w.find('[data-test="floating-player"]').classes()).not.toContain('folded')
    })

    it("does not fold while the sheet's own list scrolls", async () => {
      await useDeviceStore().load()
      await useTimerStore().start(alpha, '')
      const wrapper = mountAttached(FloatingPlayer, { global: { plugins: [pinia, router] } })
      await Promise.all([useTasksStore().loadAll(), useProjectsStore().load()])
      await flushPromises()
      await wrapper.find('[data-test="floating-player-name"]').trigger('click')
      await flushPromises()

      flick(wrapper.find<HTMLElement>('[data-test="running-sheet"]').element)
      await flushPromises()
      expect(wrapper.find('[data-test="floating-player"]').classes()).not.toContain('folded')
    })
  })

  describe('the sheet of running timers', () => {
    let beta: string
    beforeEach(async () => {
      const repo = await getRepository()
      const p = (await repo.listProjects())[0]
      beta = (await repo.createTask({ projectId: p.id, title: 'Beta' })).id
      await useDeviceStore().load()
      await useTimerStore().start(alpha, '')
      await useTimerStore().startAlongside(beta, '') // the cards' plus button
    })

    // jsdom has no PointerEvent; a MouseEvent of the same name carries clientY
    async function swipe(target: ReturnType<VueWrapper['find']>, fromY: number, toY: number) {
      const fire = (type: string, clientY: number) =>
        target.element.dispatchEvent(new MouseEvent(type, { clientY, bubbles: true }))
      fire('pointerdown', fromY)
      fire('pointermove', toY)
      fire('pointerup', toY)
      await flushPromises()
    }

    it('opens on a swipe up, listing the task and the ones tracked alongside it', async () => {
      const w = await mountIt()
      await swipe(w.find('[data-test="floating-player"]'), 700, 600)
      await flushPromises()

      const rows = w.findAll('[data-test="running-row"]')
      expect(rows.map((r) => r.find('.row-name').text())).toEqual(['Alpha', 'Beta'])
      expect(nameOf(w.find('[data-test="running-sheet"]').element)).toBe('Running timers')
    })

    it('does not open on a short drag, nor on a swipe down', async () => {
      const w = await mountIt()
      const bar = w.find('[data-test="floating-player"]')
      await swipe(bar, 700, 690)
      await swipe(bar, 700, 800)
      await flushPromises()
      expect(w.find('[data-test="running-sheet"]').exists()).toBe(false)
    })

    it('a swipe that starts on the name does not also open the task', async () => {
      await router.push('/dashboard')
      const w = await mountIt()
      const name = w.find('[data-test="floating-player-name"]')
      await swipe(name, 700, 600)
      await name.trigger('click') // the click the browser sends after the release
      await flushPromises()
      expect(router.currentRoute.value.path).toBe('/dashboard')
      expect(w.find('[data-test="running-sheet"]').exists()).toBe(true)
    })

    it('shows one dot on its edge per task running alongside', async () => {
      const w = await mountIt()
      expect(w.findAll('[data-test="running-dot"]')).toHaveLength(1)
      expect(w.find('[data-test="running-dots"]').attributes('aria-label')).toBe('2 running')
    })

    it('keeps the dots, hollow, while the group is paused', async () => {
      const w = await mountIt()
      await w.find('[data-test="floating-player-toggle"]').trigger('click')
      await flushPromises()
      expect(useTimerStore().runningEntries).toHaveLength(0)
      const dots = w.find('[data-test="running-dots"]')
      expect(dots.classes()).toContain('paused')
      expect(dots.findAll('[data-test="running-dot"]')).toHaveLength(1)
      expect(dots.attributes('aria-label')).toBe('2 paused')
    })

    it('lists every paused task, not "no timer", when opened while paused', async () => {
      const w = await mountIt()
      await w.find('[data-test="floating-player-toggle"]').trigger('click')
      await flushPromises()
      await swipe(w.find('[data-test="floating-player"]'), 700, 600)
      await flushPromises()

      const sheet = w.find('[data-test="running-sheet"]')
      expect(nameOf(sheet.element)).toBe('Paused timers')
      const rows = w.findAll('[data-test="paused-row"]')
      expect(rows.map((r) => r.find('.row-name').text())).toEqual(['Alpha', 'Beta'])
      expect(sheet.text()).not.toContain('No timer running')
    })

    it('resumes the whole paused group from the sheet', async () => {
      const w = await mountIt()
      await w.find('[data-test="floating-player-toggle"]').trigger('click')
      await flushPromises()
      await w.find('[data-test="floating-player-name"]').trigger('click')
      await w.find('[data-test="paused-resume-all"]').trigger('click')
      await flushPromises()
      expect(useTimerStore().runningEntries.map((e) => e.taskId)).toEqual([alpha, beta])
      expect(w.find('[data-test="running-sheet"]').exists()).toBe(false)
    })

    it('starts one paused task on its own from its row', async () => {
      const w = await mountIt()
      await w.find('[data-test="floating-player-toggle"]').trigger('click')
      await flushPromises()
      await w.find('[data-test="floating-player-name"]').trigger('click')
      expect(w.findAll('[data-test="paused-play"]')[1].attributes('aria-label')).toContain('Beta')
      await w.findAll('[data-test="paused-play"]')[1].trigger('click')
      await flushPromises()
      expect(useTimerStore().runningEntries.map((e) => e.taskId)).toEqual([beta])
    })

    it('says which row the AI assistant started', async () => {
      const repo = await getRepository()
      const p = (await repo.listProjects())[0]
      const gamma = (await repo.createTask({ projectId: p.id, title: 'Gamma' })).id
      await repo.startTimer(gamma, '', 'ai-assistant') // started through the MCP server
      await useTimerStore().init()
      const w = await mountIt()
      await w.find('[data-test="floating-player-name"]').trigger('click')

      const rows = w.findAll('[data-test="running-row"]')
      const aiRow = rows.find((r) => r.text().includes('Gamma'))!
      expect(aiRow.find('[data-test="running-elsewhere"]').attributes('aria-label')).toBe(
        'Started by your AI assistant',
      )
      const ownRow = rows.find((r) => r.text().includes('Alpha'))!
      expect(ownRow.find('[data-test="running-elsewhere"]').exists()).toBe(false)
    })

    it('stops one timer from its row, keeping the other', async () => {
      const w = await mountIt()
      await w.find('[data-test="floating-player-name"]').trigger('click')
      // the stop disc, not an outlined square that reads as a checkbox
      const stops = w.findAll('[data-test="running-stop"]')
      expect(stops.every((b) => b.find('[data-test="stop-icon"]').exists())).toBe(true)
      expect(stops[1].attributes('aria-label')).toContain('Beta')
      await stops[1].trigger('click')
      await flushPromises()
      expect(useTimerStore().runningEntries.map((e) => e.taskId)).toEqual([alpha])
      expect(w.findAll('[data-test="running-row"]')).toHaveLength(1)
    })

    it('opens a task from its row and puts the sheet away', async () => {
      await router.push('/dashboard')
      const w = await mountIt()
      await w.find('[data-test="floating-player-name"]').trigger('click')
      await w.findAll('.row-name')[1].trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.path).toBe('/')
      expect(w.find('[data-test="running-sheet"]').exists()).toBe(false)
    })

    it('closes on a swipe down on its head', async () => {
      const w = await mountIt()
      await w.find('[data-test="floating-player-name"]').trigger('click')
      await swipe(w.find('.sheet-head'), 300, 400)
      await flushPromises()
      expect(w.find('[data-test="running-sheet"]').exists()).toBe(false)
    })

    it('closes on Back instead of leaving the page', async () => {
      const w = await mountIt()
      await w.find('[data-test="floating-player-name"]').trigger('click')
      await flushPromises()
      expect(window.history.state?.overlay).toBeTypeOf('number')
      window.history.back()
      // another test's clean-up may pop first: wait for this pop, not any pop
      await vi.waitFor(() => expect(w.find('[data-test="running-sheet"]').exists()).toBe(false))
    })

    it('is a modal dialog that keeps Tab inside', async () => {
      const w = await mountIt()
      await w.get('[data-test="floating-player-name"]').trigger('click')
      await settle()
      const sheet = w.get('[data-test="running-sheet"]').element
      expect(sheet.getAttribute('role')).toBe('dialog')
      expect(sheet.getAttribute('aria-modal')).toBe('true')
      const first = w.findAll<HTMLElement>('.row-name')[0].element
      expect(document.activeElement).toBe(first)
      // past "Stop all", the last control, Tab comes round to the first row
      const last = w.get<HTMLElement>('[data-test="running-stop-all"]').element
      last.focus()
      pressTab(last)
      expect(document.activeElement).toBe(first)
      pressTab(first, { shift: true })
      expect(document.activeElement).toBe(last)
    })

    it('closes on Escape and gives the focus back to the bar', async () => {
      const w = await mountIt()
      const name = w.get<HTMLElement>('[data-test="floating-player-name"]')
      name.element.focus()
      await name.trigger('click')
      await settle()
      pressEscape(document.activeElement!)
      await settle()
      expect(w.find('[data-test="running-sheet"]').exists()).toBe(false)
      expect(document.activeElement).toBe(name.element)

      // opened again by a swipe while the play button had the focus: back there
      const toggle = w.get<HTMLElement>('[data-test="floating-player-toggle"]').element
      toggle.focus()
      await swipe(w.find('[data-test="floating-player"]'), 700, 600)
      await settle()
      expect(w.find('[data-test="running-sheet"]').exists()).toBe(true)
      pressEscape(document.activeElement!)
      await settle()
      expect(document.activeElement).toBe(toggle)
    })

    it('closes on a tap on the backdrop, not on one inside', async () => {
      const w = await mountIt()
      await w.get('[data-test="floating-player-name"]').trigger('click')
      await settle()
      await w.get('.hint').trigger('click')
      expect(w.find('[data-test="running-sheet"]').exists()).toBe(true)
      await w.get('[data-test="running-sheet-scrim"]').trigger('click')
      await settle()
      expect(w.find('[data-test="running-sheet"]').exists()).toBe(false)
    })
  })
})
