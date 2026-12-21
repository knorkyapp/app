import { describe, it, expect, beforeEach, vi } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter, type MemoryRepository } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useClientsStore } from '@/stores/clients'
import { localDateKey } from '@/utils/contributions'
import ReportsOverview from './ReportsOverview.vue'
import { clientScope } from '@/utils/reportScope'
import { mountAttached, settle } from '@/components/ui/dialogTesting'
import { press } from '@/components/ui/menuTesting'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

async function seedEntry(taskId: string, hours: number) {
  const repo = await getRepository()
  const start = new Date()
  start.setHours(8, 0, 0, 0)
  const end = new Date(start.getTime() + hours * 60 * 60 * 1000)
  const e = await repo.startTimer(taskId, '', 'test-device')
  await repo.updateEntry(
    e.id,
    {
      startTime: start.toISOString(),
      endTime: end.toISOString(),
      note: '',
    },
    { startTime: e.startTime, endTime: e.endTime, note: e.note, taskId: e.taskId },
  )
}

describe('ReportsOverview', () => {
  let acmeId: string

  beforeEach(async () => {
    await router.push('/') // no view left in the address by a test before
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()

    const acme = await repo.createClient({
      name: 'Acme',
      color: '#ff0000',
      hourlyRateCents: 5000,
      workspaceId: 'w1',
    })
    acmeId = acme.id
    const pa = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: acme.id,
      workspaceId: 'w1',
    })
    const ta = await repo.createTask({ projectId: pa.id, title: 'Build' })
    await seedEntry(ta.id, 1) // Acme: 1h @ 50.00

    const globex = await repo.createClient({
      name: 'Globex',
      color: '#0000ff',
      hourlyRateCents: 10000,
      workspaceId: 'w1',
    })
    const pg = await repo.createProject({
      name: 'API',
      color: '#0000ff',
      clientId: globex.id,
      workspaceId: 'w1',
    })
    const tg = await repo.createTask({ projectId: pg.id, title: 'Ship' })
    await seedEntry(tg.id, 2) // Globex: 2h @ 100.00
  })

  it('aggregates all clients when clientId is null', async () => {
    const wrapper = mountAttached(ReportsOverview, {
      props: { scope: clientScope(null) },
      global: { plugins: [createPinia(), router] },
    })
    await flushPromises()

    expect(wrapper.find('h1').text()).toBe('Reports')
    // the header carries the days worked and nothing else — no tracked total,
    // and no earnings anywhere in the DOM
    expect(wrapper.find('[data-test="days-month"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="total-time"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="earned"]').exists()).toBe(false)
    expect(wrapper.text()).not.toMatch(/250[.,]00/)
  })

  it('holds a skeleton until its figures and the agents are read, then shows all at once', async () => {
    const wrapper = mountAttached(ReportsOverview, {
      props: { scope: clientScope(null) },
      global: { plugins: [createPinia(), router] },
    })
    // nothing read yet: the skeleton, and none of the cards in sight
    expect(wrapper.find('[data-test="skeleton"]').exists()).toBe(true)
    const body = () => wrapper.get('[data-test="overview-body"]').element as HTMLElement
    expect(body().style.display).toBe('none')

    await flushPromises()
    expect(wrapper.find('[data-test="skeleton"]').exists()).toBe(false)
    expect(body().style.display).toBe('')
  })

  it('filters to a single client when given an id', async () => {
    const wrapper = mountAttached(ReportsOverview, {
      props: { scope: clientScope(acmeId) },
      global: { plugins: [createPinia(), router] },
    })
    await flushPromises()

    expect(wrapper.text()).toContain('Acme')
    expect(wrapper.find('[data-test="days-month"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="total-time"]').exists()).toBe(false)
    expect(wrapper.text()).not.toMatch(/50[.,]00/)
  })

  it('switches the Activity view between graph and calendar', async () => {
    const wrapper = mountAttached(ReportsOverview, {
      props: { scope: clientScope(null) },
      global: {
        plugins: [createPinia(), router],
        stubs: { CalendarView: { template: '<div data-test="calendar-stub" />' } },
      },
    })
    await flushPromises()

    // graph is the default view
    expect(wrapper.find('[data-test="view-graph"]').attributes('aria-selected')).toBe('true')
    expect(wrapper.find('[data-test="calendar-stub"]').exists()).toBe(false)

    // switch to calendar: a step in the address, so Back returns to the graph
    await wrapper.find('[data-test="view-calendar"]').trigger('mousedown')
    await flushPromises()
    expect(wrapper.find('[data-test="view-calendar"]').attributes('aria-selected')).toBe('true')
    expect(wrapper.find('[data-test="calendar-stub"]').exists()).toBe(true)
    expect(router.currentRoute.value.query).toEqual({ activity: 'calendar' })
    router.back()
    await flushPromises()
    expect(wrapper.find('[data-test="view-graph"]').attributes('aria-selected')).toBe('true')
  })

  it('links each Activity view to its panel and moves between them with the arrow keys', async () => {
    const wrapper = mountAttached(ReportsOverview, {
      props: { scope: clientScope(null) },
      global: {
        plugins: [createPinia(), router],
        stubs: { CalendarView: { template: '<div data-test="calendar-stub" />' } },
      },
    })
    await flushPromises()
    const graph = wrapper.get('[data-test="view-graph"]')
    const calendar = wrapper.get('[data-test="view-calendar"]')
    expect(wrapper.get('[role="tablist"]').attributes('aria-label')).toBeTruthy()
    expect(graph.attributes('role')).toBe('tab')
    const panel = wrapper.get('[role="tabpanel"]')
    expect(panel.attributes('aria-labelledby')).toBe(graph.attributes('id'))
    expect(graph.attributes('aria-controls')).toBe(panel.attributes('id'))

    await settle() // Reka attaches its key listeners after the first render
    ;(graph.element as HTMLElement).focus()
    press('ArrowRight')
    await settle()
    expect(document.activeElement).toBe(calendar.element)
    expect(calendar.attributes('aria-selected')).toBe('true')
    expect(graph.attributes('aria-selected')).toBe('false')
    // the panel being left is only hidden while it fades out
    expect(wrapper.get('[role="tabpanel"]:not([hidden])').attributes('aria-labelledby')).toBe(
      calendar.attributes('id'),
    )
    expect(wrapper.find('[data-test="calendar-stub"]').exists()).toBe(true)

    press('ArrowLeft')
    await settle()
    expect(graph.attributes('aria-selected')).toBe('true')
    expect(wrapper.find('[data-test="calendar-stub"]').exists()).toBe(false)
  })

  it('opens the add-time form from a day in its calendar', async () => {
    const wrapper = mountAttached(ReportsOverview, {
      props: { scope: clientScope(null) },
      global: {
        plugins: [createPinia(), router],
        stubs: {
          CalendarView: {
            template: `<button data-test="fake-day" @click="$emit('add-time', '2026-07-14', 600)" />`,
            emits: ['add-time'],
          },
        },
      },
    })
    await flushPromises()
    await wrapper.find('[data-test="view-calendar"]').trigger('mousedown')
    await flushPromises() // the view goes through the address
    expect(wrapper.find('[data-test="add-day-time"]').exists()).toBe(false)

    await wrapper.find('[data-test="fake-day"]').trigger('click')
    expect(wrapper.find('[data-test="add-day-time"]').exists()).toBe(true)
    await wrapper.find('[data-test="add-day-time-cancel"]').trigger('click')
    expect(wrapper.find('[data-test="add-day-time"]').exists()).toBe(false)
  })
})

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/', component: { template: '<div />' } }],
})

async function mountView(clientId: string) {
  const pinia = createPinia()
  setActivePinia(pinia)
  await useClientsStore().loadAll()
  const wrapper = mountAttached(ReportsOverview, {
    props: { scope: clientScope(clientId) },
    global: { plugins: [pinia, router], stubs: { CalendarView: true, ContributionGraph: true } },
  })
  await flushPromises()
  return wrapper
}

describe('ReportsOverview work-goal card', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it('shows the goal card only when the client has a goal set', async () => {
    const repo = await getRepository()
    const withGoal = await repo.createClient({
      name: 'Acme',
      color: '#ff0000',
      goals: [{ label: '', minutes: 3600 }],
      workspaceId: 'w1',
    })
    const noGoal = await repo.createClient({ name: 'Beta', color: '#00ff00', workspaceId: 'w1' })

    const a = await mountView(withGoal.id)
    expect(a.find('[data-test="work-goal-card"]').exists()).toBe(true)

    const b = await mountView(noGoal.id)
    expect(b.find('[data-test="work-goal-card"]').exists()).toBe(false)
  })
})

describe('ReportsOverview month report navigation', () => {
  let acmeId: string
  let reportRouter: Router

  beforeEach(async () => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    reportRouter = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', component: { template: '<div />' } },
        { path: '/reports/:month', component: { template: '<div />' } },
      ],
    })

    const repo = await getRepository()
    const acme = await repo.createClient({
      name: 'Acme',
      color: '#ff0000',
      hourlyRateCents: 5000,
      workspaceId: 'w1',
    })
    acmeId = acme.id
    const proj = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: acme.id,
      workspaceId: 'w1',
    })
    const task = await repo.createTask({ projectId: proj.id, title: 'Build' })
    await seedEntry(task.id, 1) // today, so this month's bucket renders a Report button
  })

  async function mountWithReportRouter(clientId: string | null) {
    const pinia = createPinia()
    setActivePinia(pinia)
    const wrapper = mountAttached(ReportsOverview, {
      props: { scope: clientScope(clientId) },
      global: {
        plugins: [pinia, reportRouter],
        stubs: { CalendarView: true, ContributionGraph: true },
      },
    })
    await flushPromises()
    return wrapper
  }

  it('navigates to the month report for that month when the Report button is clicked', async () => {
    const wrapper = await mountWithReportRouter(null)
    const pushSpy = vi.spyOn(reportRouter, 'push')

    await wrapper.find('[data-test="month-report"]').trigger('click')
    await flushPromises()

    expect(pushSpy).toHaveBeenCalledTimes(1)
    const call = pushSpy.mock.calls[0][0] as { path: string; query: Record<string, string> }
    // the month key comes from the activity tree, so derive the expectation the
    // same way rather than hardcoding a month that rots
    expect(call.path).toBe(`/reports/${localDateKey(new Date()).slice(0, 7)}`)
    expect(call.query.client).toBeUndefined()
  })

  it('scopes the month report to the selected client via the client query param', async () => {
    const wrapper = await mountWithReportRouter(acmeId)
    const pushSpy = vi.spyOn(reportRouter, 'push')

    await wrapper.find('[data-test="month-report"]').trigger('click')
    await flushPromises()

    const call = pushSpy.mock.calls[0][0] as { path: string; query: Record<string, string> }
    expect(call.query.client).toBe(acmeId)
  })
})

describe('ReportsOverview agent work', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
  })

  it("changes none of the person's figures", async () => {
    const repo = await getRepository()
    const acme = await repo.createClient({
      name: 'Acme',
      color: '#ff0000',
      goals: [{ label: '', minutes: 3600 }],
      workspaceId: 'w1',
    })
    const project = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: acme.id,
      workspaceId: 'w1',
    })
    const task = await repo.createTask({ projectId: project.id, title: 'Build' })
    await seedEntry(task.id, 1)

    const figures = (w: Awaited<ReturnType<typeof mountView>>) => ({
      head: w.find('.ov-head').text(),
      goal: w.find('[data-test="work-goal-card"]').text(),
    })
    const before = figures(await mountView(acme.id))

    const now = new Date()
    const days = [
      localDateKey(now),
      localDateKey(new Date(now.getFullYear(), now.getMonth(), 1)),
      localDateKey(new Date(now.getFullYear(), now.getMonth(), 2)),
    ]
    await (repo as MemoryRepository).seedAgentWork(
      days.map((day, i) => ({
        id: `aw-${i}`,
        agent: 'claude-code',
        sessionId: `s${i}`,
        day,
        taskId: task.id,
        projectId: project.id,
        model: 'claude-opus-5-5',
        startedAt: `${day}T08:00:00.000Z`,
        lastAt: `${day}T12:00:00.000Z`,
        workMs: 4 * 3_600_000,
        turns: 9,
        inputTokens: 1_000_000,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      })),
    )
    const after = await mountView(acme.id)

    expect(after.find('[data-test="agent-work-card"]').exists()).toBe(true)
    expect(figures(after)).toEqual(before)
  })
})
