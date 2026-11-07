import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory } from 'vue-router'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useWorkingDaysStore } from '@/stores/workingDays'
import { useTimerStore } from '@/stores/timer'
import { useTasksStore } from '@/stores/tasks'
import { useViewStore } from '@/stores/view'
import { useProjectsStore } from '@/stores/projects'
import { useClientsStore } from '@/stores/clients'
import { useWorkspacesStore } from '@/stores/workspaces'
import { useToastsStore } from '@/stores/toasts'
import { formatHoursMinutes } from '@/utils/duration'
import { monthDays } from '@/utils/workGoal'
import { i18n } from '@/i18n'
import TodayTotal from './TodayTotal.vue'
import TaskDrawer from './TaskDrawer.vue'
import { mountAttached, pressEscape, settle } from './ui/dialogTesting'
import { page } from './ui/menuTesting'

let activePinia: ReturnType<typeof createPinia>
let taskId1: string
let taskId2: string
let wrapper: VueWrapper | null = null

let router: ReturnType<typeof createRouter>

function mountIt(props: { compact?: boolean } = {}, { realDrawer = false } = {}) {
  router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/:any(.*)*', component: { template: '<div />' } }],
  })
  return mountAttached(TodayTotal, {
    props,
    global: { plugins: [activePinia, router], stubs: realDrawer ? {} : { TaskDrawer: true } },
  })
}

/** Ten finished minutes on `taskId` today, the tasks loaded, and the popup open. */
async function openWithTimeOn(taskId: string, { realDrawer = false } = {}) {
  const end = new Date()
  const repo = await getRepository()
  await repo.createEntry({
    taskId,
    startTime: clampedStart(600_000, end).toISOString(),
    endTime: end.toISOString(),
    note: '',
  })
  await useTasksStore().loadAll()
  wrapper = mountIt({}, { realDrawer })
  await flushPromises()
  await wrapper.find('[data-test="today-total"]').trigger('click')
  await flushPromises()
  return wrapper
}

/**
 * A "started N ms ago" fixture clamped to never start before local midnight.
 * Between 00:00 and 01:00, `Date.now() - msAgo` alone can land the start on
 * *yesterday*, which todayRange() then excludes from the total — clamping
 * keeps the fixture meaningful (and the assertion honest) at every hour.
 */
function clampedStart(msAgo: number, end: Date): Date {
  const startOfToday = new Date(end.getFullYear(), end.getMonth(), end.getDate())
  return new Date(Math.max(end.getTime() - msAgo, startOfToday.getTime()))
}

/**
 * The BlinkingClock text for the span [start, end]. Mirrors the component's own
 * branch — seconds under a minute (e.g. "42s"), blinking H:MM (colon or space) at
 * or above it — so the assertion stays honest even when a clamped fixture lands
 * under 60s (possible in the first minute after local midnight).
 */
function hmRegex(start: Date, end: Date): RegExp {
  const ms = end.getTime() - start.getTime()
  if (ms < 60_000) {
    return new RegExp(`${Math.floor(ms / 1000)}s$`)
  }
  const totalMinutes = Math.floor(ms / 60_000)
  const h = Math.floor(totalMinutes / 60)
  const m = totalMinutes % 60
  return new RegExp(`${h}[:\\s]${String(m).padStart(2, '0')}`)
}

describe('TodayTotal', () => {
  beforeEach(async () => {
    activePinia = createPinia()
    setActivePinia(activePinia)
    __setRepository(createMemoryAdapter())
    localStorage.clear()
    const repo = await getRepository()
    const cust = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
    const p = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: cust.id,
      workspaceId: 'w1',
    })
    taskId1 = (await repo.createTask({ projectId: p.id, title: 'Alpha' })).id
    taskId2 = (await repo.createTask({ projectId: p.id, title: 'Beta' })).id
  })

  afterEach(async () => {
    i18n.global.locale.value = 'en'
    setActivePinia(activePinia)
    const timer = useTimerStore()
    if (timer.runningEntries.length > 0) await timer.stopAll()
    wrapper?.unmount()
    wrapper = null
  })

  it('is there before anything ran today, labelled and at zero', async () => {
    wrapper = mountIt()
    await flushPromises()

    expect(wrapper.find('[data-test="today-label"]').text()).toBe('Work today')
    expect(wrapper.find('[data-test="today-total"]').text()).toMatch(/0s$/)
  })

  it('shows the time alone when compact, where the bar has no room for the words', async () => {
    wrapper = mountIt({ compact: true })
    await flushPromises()

    expect(wrapper.find('[data-test="today-label"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="today-total"]').text()).toMatch(/0s$/)
  })

  it("shows today's total worked time (all tasks), not the current session", async () => {
    wrapper = mountIt()
    await flushPromises()

    const timer = useTimerStore()
    const tasks = useTasksStore()
    await Promise.all([
      tasks.loadAll(),
      useProjectsStore().loadAll(),
      useWorkspacesStore().loadAll(),
    ])

    // a past, finished session today on task1 (clamped so it can't spill into
    // yesterday when this runs between 00:00 and 01:00 local time)
    const end = new Date()
    const start = clampedStart(3_600_000, end)
    const repo = await getRepository()
    await repo.createEntry({
      taskId: taskId1,
      startTime: start.toISOString(),
      endTime: end.toISOString(),
      note: '',
    })
    await tasks.loadTotals()

    await timer.start(taskId1, '') // new live session starts at 0
    await flushPromises()

    // the clock reflects today's total (finished + live), shown as a blinking
    // H:MM clock (the ':' may be a space mid-blink)
    expect(wrapper.find('[data-test="today-total"]').text()).toMatch(hmRegex(start, end))
  })

  it('opens the popup from the total and breaks it down per task, longest first', async () => {
    wrapper = mountIt()
    await flushPromises()

    const tasks = useTasksStore()
    const repo = await getRepository()
    // two finished sessions today on different tasks (clamped so neither can
    // spill into yesterday when this runs between 00:00 and 01:00 local time)
    const end = new Date()
    const start1 = clampedStart(3_600_000, end)
    // derive start2 from start1 (not from `end`) so its span is always strictly
    // shorter than start1's, even when both would otherwise clamp to the same
    // midnight instant — that keeps the longest-first assertion a real check
    const start2 = new Date(start1.getTime() + (end.getTime() - start1.getTime()) / 2)
    await repo.createEntry({
      taskId: taskId1,
      startTime: start1.toISOString(),
      endTime: end.toISOString(),
      note: '',
    })
    await repo.createEntry({
      taskId: taskId2,
      startTime: start2.toISOString(),
      endTime: end.toISOString(),
      note: '',
    })
    await tasks.loadAll()
    await tasks.loadTotals()
    await flushPromises()

    expect(page().find('[data-test="today-pop"]').exists()).toBe(false)
    await wrapper.find('[data-test="today-total"]').trigger('click')
    await flushPromises()

    expect(page().find('[data-test="today-pop"]').exists()).toBe(true)
    const rows = page().findAll('[data-test="today-task"]')
    expect(rows).toHaveLength(2)
    expect(rows[0].text()).toContain('Alpha')
    expect(rows[0].text()).toContain(formatHoursMinutes(end.getTime() - start1.getTime()))
  })

  it('closes the popup on Escape and gives the focus back to the total', async () => {
    const w = await openWithTimeOn(taskId1)
    const total = w.get('[data-test="today-total"]').element as HTMLElement
    expect(total.getAttribute('aria-expanded')).toBe('true')
    await settle()

    pressEscape(page().get('[data-test="today-task"]').element)
    await settle()

    expect(page().find('[data-test="today-pop"]').exists()).toBe(false)
    expect(total.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(total)
  })

  it('closes the popup on a press outside it', async () => {
    await openWithTimeOn(taskId1)
    await settle()

    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    await settle()

    expect(page().find('[data-test="today-pop"]').exists()).toBe(false)
  })

  /** A task that is gone still has time today; its row says so in the app's language. */
  it('names a task it cannot find in the app language', async () => {
    i18n.global.locale.value = 'de'
    wrapper = mountIt()
    await flushPromises()

    const end = new Date()
    const repo = await getRepository()
    await repo.createEntry({
      taskId: taskId1,
      startTime: clampedStart(600_000, end).toISOString(),
      endTime: end.toISOString(),
      note: '',
    })
    // The tasks list is never loaded, so the task is unknown here.
    await wrapper.find('[data-test="today-total"]').trigger('click')
    await flushPromises()

    const row = page().find('[data-test="today-task"]')
    expect(row.text()).toContain('Aufgabe')
    // nothing to open: the row is inert
    expect(row.attributes('disabled')).toBeDefined()
  })

  it('opens an open task in the side panel and closes the popup', async () => {
    const w = await openWithTimeOn(taskId1)

    expect(w.findComponent(TaskDrawer).exists()).toBe(false)
    await page().find('[data-test="today-task"]').trigger('click')
    await flushPromises()

    expect(page().find('[data-test="today-pop"]').exists()).toBe(false)
    expect(w.findComponent(TaskDrawer).props('task')).toMatchObject({ id: taskId1 })
    expect(useViewStore().highlightTaskId).toBeNull()
  })

  // The row that opened the side panel goes with its popup; closing the panel
  // puts the focus back on the total the popup hung from.
  it('gives the focus back to the total when the side panel opened from the popup closes', async () => {
    const w = await openWithTimeOn(taskId1, { realDrawer: true })
    const total = w.get('[data-test="today-total"]').element as HTMLElement
    await settle()
    const row = page().get('[data-test="today-task"]').element as HTMLElement
    row.focus()
    row.click()
    await settle()
    const drawer = page().find('[data-test="task-drawer"]')
    expect(drawer.exists()).toBe(true)
    expect(drawer.element.contains(document.activeElement)).toBe(true)

    pressEscape(document.activeElement!)
    await settle()
    expect(page().find('[data-test="task-drawer"]').exists()).toBe(false)
    expect(document.activeElement).toBe(total)
  })

  it('jumps to a done task on the Tasks screen and flags it to flash', async () => {
    const repo = await getRepository()
    await repo.setTaskDone(taskId2, true)
    const w = await openWithTimeOn(taskId2)
    await router.push('/report/2026-10')

    const row = page().find('[data-test="today-task"]')
    expect(row.classes()).toContain('done')
    await row.trigger('click')
    await flushPromises()

    expect(page().find('[data-test="today-pop"]').exists()).toBe(false)
    expect(w.findComponent(TaskDrawer).exists()).toBe(false)
    expect(router.currentRoute.value.path).toBe('/')
    expect(useViewStore().highlightTaskId).toBe(taskId2)
  })

  describe('per client', () => {
    /** Ten finished minutes today on a new task, in a new project of `clientId`. */
    async function tenMinutesOn(clientId: string | null, title: string) {
      const repo = await getRepository()
      const p = await repo.createProject({
        name: title,
        color: '#000000',
        clientId,
        workspaceId: 'w1',
      })
      const task = await repo.createTask({ projectId: p.id, title })
      const end = new Date()
      await repo.createEntry({
        taskId: task.id,
        startTime: clampedStart(600_000, end).toISOString(),
        endTime: end.toISOString(),
        note: '',
      })
    }

    async function open() {
      // every day a working day, so a weekend run measures the same as a weekday
      const now = new Date()
      for (const d of monthDays(now).filter((d) => d.isWeekend)) {
        await useWorkingDaysStore().toggle(d.dateKey)
      }
      await useTasksStore().loadAll()
      wrapper = mountIt()
      await flushPromises()
      await wrapper.find('[data-test="today-total"]').trigger('click')
      await flushPromises()
      return wrapper
    }

    it('lists clients first, then each project without a client under its own name', async () => {
      const repo = await getRepository()
      const beta = await repo.createClient({ name: 'Beta', color: '#0000ff', workspaceId: 'w1' })
      // more time without a client than with Beta: last all the same
      await tenMinutesOn(null, 'Loose')
      await tenMinutesOn(null, 'Errand')
      await tenMinutesOn(beta.id, 'Audit')

      await open()

      const names = page()
        .findAll('[data-test="today-client-name"]')
        .map((n) => n.text())
      expect(names[0]).toBe('Beta')
      expect(names.slice(1).sort()).toEqual(['Errand', 'Loose'])
      const [betaGroup, loose] = page().findAll('[data-test="today-client"]')
      expect(betaGroup.find('[data-test="today-project-name"]').text()).toBe('Audit')
      expect(betaGroup.find('[data-test="today-task"]').text()).toContain('Audit')
      // a project without a client is the heading itself, with no line of its own
      expect(loose.find('[data-test="today-project"]').exists()).toBe(false)
      expect(loose.findAll('[data-test="today-task"]')).toHaveLength(1)
    })

    it('draws one circle per goal, filled once today covers that goal’s share', async () => {
      const repo = await getRepository()
      const beta = await repo.createClient({
        name: 'Beta',
        color: '#0000ff',
        workspaceId: 'w1',
        // a minute a month is covered by ten minutes today; 10,000 hours is not
        goals: [
          { label: 'Huge', minutes: 600_000 },
          { label: 'Tiny', minutes: 1 },
        ],
      })
      await tenMinutesOn(beta.id, 'Audit')

      await open()

      const dots = page().findAll('[data-test="today-goal"]')
      expect(dots.map((d) => d.classes().includes('reached'))).toEqual([true, false])
      expect(dots[0].attributes('title')).toMatch(/^Tiny: /)
      expect(page().find('[data-test="today-goals"]').attributes('aria-label')).toBe(
        'Today’s share done for 1 of 2 goals',
      )
    })

    it('draws no circles for a client without goals', async () => {
      await openWithTimeOn(taskId1)
      expect(page().find('[data-test="today-goals"]').exists()).toBe(false)
    })

    describe('where tasks belong, and a workspace left out', () => {
      // These add ten-minute spans and expect their sum, which needs ten
      // minutes of today behind the clock: just after midnight there are not.
      // Only Date is faked; timers and promises run as usual.
      beforeEach(() => {
        const noon = new Date()
        noon.setHours(12, 0, 0, 0)
        vi.useFakeTimers({ toFake: ['Date'], now: noon })
      })
      afterEach(() => vi.useRealTimers())
      const headTime = () => page().get('[data-test="today-pop"] .today-head strong').text()
      const clock = () => wrapper!.get('[data-test="today-total"]').text()
      /** What a span of `minutes` ago to now shows on the clock, midnight clamped. */
      function clockOf(minutes: number): RegExp {
        const end = new Date()
        const start = clampedStart(minutes * 60_000, end)
        return hmRegex(new Date(0), new Date(end.getTime() - start.getTime()))
      }
      async function tenMinutesIn(
        workspaceId: string,
        title: string,
        clientId: string | null = null,
      ) {
        const repo = await getRepository()
        const p = await repo.createProject({ name: title, color: '#000000', clientId, workspaceId })
        const task = await repo.createTask({ projectId: p.id, title })
        const end = new Date()
        await repo.createEntry({
          taskId: task.id,
          startTime: clampedStart(600_000, end).toISOString(),
          endTime: end.toISOString(),
          note: '',
        })
      }
      async function aWorkspace(inDailyTotal: boolean) {
        const repo = await getRepository()
        const w = await repo.createWorkspace({ name: 'W', color: '#000000', inDailyTotal })
        return w.id
      }

      it('names the client and the project of a task', async () => {
        const repo = await getRepository()
        const beta = await repo.createClient({ name: 'Beta', color: '#0000ff', workspaceId: 'w1' })
        await tenMinutesOn(beta.id, 'Audit')
        await open()

        expect(page().get('[data-test="today-client-name"]').text()).toBe('Beta')
        expect(page().get('[data-test="today-project-name"]').text()).toBe('Audit')
        expect(page().get('[data-test="today-project"] [data-test="today-task"]').text()).toContain(
          'Audit',
        )
      })

      it('gives a client’s tasks without a project no project line', async () => {
        const repo = await getRepository()
        const beta = await repo.createClient({ name: 'Beta', color: '#0000ff', workspaceId: 'w1' })
        const project = await repo.ensureDefaultProject({ clientId: beta.id, name: 'No project' })
        const task = await repo.createTask({ projectId: project.id, title: 'Loose task' })
        const end = new Date()
        await repo.createEntry({
          taskId: task.id,
          startTime: clampedStart(600_000, end).toISOString(),
          endTime: end.toISOString(),
          note: '',
        })
        await open()

        expect(page().find('[data-test="today-project"]').exists()).toBe(false)
        expect(page().get('[data-test="today-task"]').text()).toContain('Loose task')
      })

      it('counts everything when no workspace is switched off', async () => {
        await tenMinutesIn(await aWorkspace(true), 'One')
        await tenMinutesIn(await aWorkspace(true), 'Two')
        await open()

        expect(clock()).toMatch(clockOf(20))
        expect(page().find('.left-out').exists()).toBe(false)
      })

      it('leaves a switched-off workspace out of the total and lists it dimmed', async () => {
        await tenMinutesIn(await aWorkspace(true), 'Counted')
        await tenMinutesIn(await aWorkspace(false), 'Private')
        await open()

        expect(clock()).toMatch(clockOf(10))
        const groups = page().findAll('[data-test="today-client"]')
        expect(groups).toHaveLength(2)
        const left = groups.find((g) => g.text().includes('Private'))!
        const counted = groups.find((g) => g.text().includes('Counted'))!
        expect(left.classes()).toContain('left-out')
        expect(counted.classes()).not.toContain('left-out')
        expect(headTime()).toBe(counted.get('[data-test="today-client-time"]').text())
      })

      it('leaves out a switched-off workspace’s clients too', async () => {
        const repo = await getRepository()
        const off = await aWorkspace(false)
        const client = await repo.createClient({
          name: 'Own',
          color: '#000000',
          workspaceId: off,
        })
        await tenMinutesIn(off, 'With a client', client.id)
        await tenMinutesIn(await aWorkspace(true), 'Counted')
        await open()

        expect(clock()).toMatch(clockOf(10))
        const own = page()
          .findAll('[data-test="today-client"]')
          .find((g) => g.text().includes('With a client'))!
        expect(own.classes()).toContain('left-out')
      })

      it('leaves a switched-off workspace out of the bar before the popup was ever opened', async () => {
        await tenMinutesIn(await aWorkspace(true), 'Counted')
        await tenMinutesIn(await aWorkspace(false), 'Private')
        await Promise.all([
          useTasksStore().loadAll(),
          useProjectsStore().loadAll(),
          useWorkspacesStore().loadAll(),
          useTasksStore().loadTotals(), // as the title bar does at launch
        ])
        wrapper = mountIt()
        await flushPromises()

        expect(clock()).toMatch(clockOf(10))
      })

      describe('the switch beside a workspace', () => {
        const switchOf = (name: string) =>
          page().get(
            `[data-test="today-total-switch"][aria-label="Include in daily total: ${name}"]`,
          )
        async function namedWorkspace(name: string, inDailyTotal = true) {
          const repo = await getRepository()
          const w = await repo.createWorkspace({ name, color: '#000000', inDailyTotal })
          return w.id
        }

        it('shows beside each workspace with work today, once', async () => {
          await tenMinutesIn(await namedWorkspace('Work'), 'One')
          const own = await namedWorkspace('Private', false)
          await tenMinutesIn(own, 'Two')
          await tenMinutesIn(own, 'Three')
          await open()

          const names = page()
            .findAll('[data-test="today-workspace-name"]')
            .map((n) => n.text())
          expect(names.sort()).toEqual(['Private', 'Work'])
          expect(page().findAll('[data-test="today-total-switch"]')).toHaveLength(2)
          expect(switchOf('Private').attributes('aria-checked')).toBe('false')
          expect(switchOf('Work').attributes('aria-checked')).toBe('true')
        })

        it('takes the workspace out of the total and saves it, and puts it back', async () => {
          await tenMinutesIn(await namedWorkspace('Work'), 'Counted')
          const own = await namedWorkspace('Private')
          await tenMinutesIn(own, 'Own work')
          await open()
          expect(clock()).toMatch(clockOf(20))

          await switchOf('Private').trigger('click')
          await flushPromises()

          expect(clock()).toMatch(clockOf(10))
          const repo = await getRepository()
          const saved = (await repo.listWorkspaces()).find((w) => w.id === own)
          expect(saved?.inDailyTotal).toBe(false)
          // still there, and the switch stays usable
          expect(page().get('[data-test="today-pop"]').text()).toContain('Own work')
          expect(switchOf('Private').attributes('aria-checked')).toBe('false')

          await switchOf('Private').trigger('click')
          await flushPromises()
          expect(clock()).toMatch(clockOf(20))
        })

        it('moves at once and ignores a click while it saves', async () => {
          await tenMinutesIn(await namedWorkspace('Private'), 'Own work')
          await open()
          const repo = await getRepository()
          const write = repo.updateWorkspace.bind(repo)
          let finish = () => {}
          let writes = 0
          repo.updateWorkspace = async (w, baseline) => {
            writes++
            await new Promise<void>((resolve) => (finish = resolve))
            return write(w, baseline)
          }
          const state = () => switchOf('Private').attributes('aria-checked')

          await switchOf('Private').trigger('click')
          await flushPromises()
          expect(state()).toBe('false') // no snap back during the save

          await switchOf('Private').trigger('click') // changes their mind too early
          await flushPromises()
          expect(state()).toBe('false')
          expect(writes).toBe(1)

          finish()
          await flushPromises()
          expect(state()).toBe('false')
          expect(clock()).toMatch(/0s$/)
        })

        it('says so and shows what is saved when the save fails', async () => {
          await tenMinutesIn(await namedWorkspace('Private'), 'Own work')
          await open()
          const repo = await getRepository()
          repo.updateWorkspace = () => Promise.reject(new Error('disk full'))

          await switchOf('Private').trigger('click')
          await flushPromises()

          expect(switchOf('Private').attributes('aria-checked')).toBe('true')
          expect(clock()).toMatch(clockOf(10))
          expect(useToastsStore().items.map((x) => x.message)).toEqual([
            'Could not save "Include in daily total": disk full',
          ])
        })
      })

      it('holds the clock until it can tell what is left out, so private time never shows', async () => {
        await tenMinutesIn(await aWorkspace(false), 'Private')
        await Promise.all([useTasksStore().loadAll(), useTasksStore().loadTotals()])
        wrapper = mountIt()
        await flushPromises()
        expect(clock()).toMatch(/0s$/)

        await useProjectsStore().loadAll()
        await flushPromises()
        expect(clock()).toMatch(/0s$/) // the workspaces are still unknown

        await useWorkspacesStore().loadAll()
        await flushPromises()
        expect(clock()).toMatch(/0s$/) // now known: it stays out for good
      })

      it('shows the time once it can tell that nothing is left out', async () => {
        await tenMinutesIn(await aWorkspace(true), 'Counted')
        await Promise.all([useTasksStore().loadAll(), useTasksStore().loadTotals()])
        wrapper = mountIt()
        await flushPromises()
        expect(clock()).toMatch(/0s$/)

        await Promise.all([useProjectsStore().loadAll(), useWorkspacesStore().loadAll()])
        await flushPromises()
        expect(clock()).toMatch(clockOf(10))
      })

      it('goes by the workspace the popup lists a client under, for the clock too', async () => {
        const repo = await getRepository()
        const off = await aWorkspace(false)
        const client = await repo.createClient({
          name: 'Own',
          color: '#000000',
          workspaceId: off,
        })
        await tenMinutesIn(off, 'Odd', client.id)
        await open()
        // a synced row could disagree with its client, which local writes refuse
        const projects = useProjectsStore()
        projects.lookup = new Map(
          [...projects.lookup].map(([id, p]) => [id, { ...p, workspaceId: 'elsewhere' }]),
        )
        await flushPromises()

        expect(page().get('[data-test="today-client"]').classes()).toContain('left-out')
        expect(clock()).toMatch(/0s$/)
      })

      it('puts a client’s no-project tasks under Other when it cannot see the client', async () => {
        const repo = await getRepository()
        const client = await repo.createClient({
          name: 'Beta',
          color: '#0000ff',
          workspaceId: 'w1',
        })
        const project = await repo.ensureDefaultProject({ clientId: client.id, name: 'No project' })
        const task = await repo.createTask({ projectId: project.id, title: 'Loose task' })
        const end = new Date()
        await repo.createEntry({
          taskId: task.id,
          startTime: clampedStart(600_000, end).toISOString(),
          endTime: end.toISOString(),
          note: '',
        })
        await open()
        useClientsStore().lookup = new Map()
        await flushPromises()

        expect(page().get('[data-test="today-client-name"]').text()).toBe('Other')
        expect(page().get('[data-test="today-pop"]').text()).not.toContain('No project')
      })

      it('puts tasks it cannot place under their own heading', async () => {
        await tenMinutesOn(null, 'Own work')
        await open()
        useProjectsStore().lookup = new Map()
        await flushPromises()

        expect(page().get('[data-test="today-client-name"]').text()).toBe('Other')
      })
    })
  })
})
