import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { createMemoryAdapter, type MemoryRepository } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { dayRange } from '@/utils/dayReview'
import DayReviewView from './DayReviewView.vue'

// "Now" is noon on Friday 4 December 2026, local time.
const NOW = new Date(2026, 11, 4, 12, 0)
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).toISOString()

let router: Router
let wrapper: VueWrapper | null = null

async function seed() {
  const repo = await getRepository()
  const project = await repo.createProject({ name: 'Site', color: '#00aa00', workspaceId: 'w1' })
  const build = await repo.createTask({ projectId: project.id, title: 'Build' })
  const write = await repo.createTask({ projectId: project.id, title: 'Write' })
  // yesterday: Build 1 h in two entries, Write 2 h
  for (const [taskId, from, to] of [
    [build.id, at(3, 9), at(3, 9, 30)],
    [build.id, at(3, 14), at(3, 14, 30)],
    [write.id, at(3, 10), at(3, 12)],
    // today: Write 15 min
    [write.id, at(4, 8), at(4, 8, 15)],
  ]) {
    await repo.createEntry({ taskId, startTime: from, endTime: to, note: '' })
  }
  return { build, write }
}

async function mountAt(path: string) {
  const pinia = createPinia()
  setActivePinia(pinia)
  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: { template: '<div />' } },
      { path: '/task/:id/edit', component: { template: '<div />' } },
    ],
  })
  await router.push(path)
  await router.isReady()
  wrapper = mount(DayReviewView, { global: { plugins: [pinia, router] } })
  await flushPromises()
  return wrapper
}

const taskNames = (w: VueWrapper) =>
  w.findAll('[data-test="day-review-task"]').map((el) => el.text())
const total = (w: VueWrapper) => w.get('[data-test="day-review-total"]').text()

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  __setRepository(createMemoryAdapter())
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  vi.useRealTimers()
})

describe('DayReviewView', () => {
  it('shows yesterday by default: one row per task, most time first, with the total', async () => {
    await seed()
    const w = await mountAt('/?panel=day-review')
    expect(w.get('[data-test="day-review-day"]').text()).toContain('Yesterday')
    expect(taskNames(w)).toEqual(['Write', 'Build'])
    expect(total(w)).toContain('3h 0m')
  })

  it('counts the tasks and splits the bar by each task’s share of the day', async () => {
    await seed()
    const w = await mountAt('/?panel=day-review')
    expect(w.get('[data-test="day-review-count"]').text()).toBe('2 tasks')
    const segs = w.findAll('[data-test="day-review-bar"] .seg')
    // Write 2 h, then Build 1 h
    expect(segs.map((s) => (s.element as HTMLElement).style.flexGrow)).toEqual([
      String(2 * 3_600_000),
      String(3_600_000),
    ])
    expect(segs[0].attributes('title')).toBe('Write: 2h 0m')
    expect(w.get('[data-test="day-review-bar"]').attributes('aria-hidden')).toBe('true')
  })

  it('shows no bar on a day without time', async () => {
    await seed()
    const w = await mountAt('/?panel=day-review&day=2026-12-01')
    expect(w.find('[data-test="day-review-bar"]').exists()).toBe(false)
    expect(w.get('[data-test="day-review-count"]').text()).toBe('no tasks')
  })

  it('steps back a day and forward to today, keeping the panel open', async () => {
    await seed()
    const w = await mountAt('/?panel=day-review')

    await w.get('[data-test="day-review-previous"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query).toMatchObject({
      panel: 'day-review',
      day: '2026-12-02',
    })
    expect(w.find('[data-test="day-review-empty"]').exists()).toBe(true)

    await w.get('[data-test="day-review-today"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.day).toBe('2026-12-04')
    expect(taskNames(w)).toEqual(['Write'])
    expect(w.get('[data-test="day-review-next"]').attributes('disabled')).toBeDefined()
    expect(w.find('[data-test="day-review-today"]').exists()).toBe(false)
  })

  it('each day is a history step: Back shows the day before', async () => {
    await seed()
    const w = await mountAt('/?panel=day-review')
    await w.get('[data-test="day-review-previous"]').trigger('click')
    await flushPromises()
    await w.get('[data-test="day-review-previous"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.day).toBe('2026-12-01')
    router.back()
    await flushPromises()
    expect(router.currentRoute.value.query.day).toBe('2026-12-02')
    router.back()
    await flushPromises()
    expect(router.currentRoute.value.query.day).toBeUndefined()
    expect(taskNames(w)).toEqual(['Write', 'Build'])
  })

  it('stepping forward to yesterday leaves the day out of the link', async () => {
    await seed()
    const w = await mountAt('/?panel=day-review&day=2026-12-02')
    await w.get('[data-test="day-review-next"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.query.day).toBeUndefined()
    expect(taskNames(w)).toEqual(['Write', 'Build'])
  })

  it('changes a task’s time on that day only', async () => {
    const { build, write } = await seed()
    const w = await mountAt('/?panel=day-review')

    const buildRow = w.findAll('[data-test="day-review-row"]')[1]
    await buildRow.get('[data-test="duration-edit"]').trigger('click')
    await buildRow.get('[data-test="duration-input"]').setValue('2h')
    await buildRow.get('[data-test="duration-input"]').trigger('keyup.enter')
    await flushPromises()

    const repo = await getRepository()
    const yesterday = await repo.listEntries(dayRange('2026-12-03'))
    const sum = (taskId: string) =>
      yesterday.filter((e) => e.taskId === taskId).reduce((s, e) => s + e.durationMs, 0)
    expect(sum(build.id)).toBe(2 * 3_600_000)
    expect(sum(write.id)).toBe(2 * 3_600_000)
    // today's time on the other task is untouched
    const today = await repo.listEntries(dayRange('2026-12-04'))
    expect(today.map((e) => e.durationMs)).toEqual([15 * 60_000])
    expect(total(w)).toContain('4h 0m')
  })

  it('gives each task its own colour, in the bar and beside its row', async () => {
    await seed()
    const w = await mountAt('/?panel=day-review')
    const segs = w.findAll('[data-test="day-review-seg"]').map((s) => s.attributes('style'))
    const dots = w.findAll('[data-test="day-review-dot"]').map((d) => d.attributes('style'))
    expect(new Set(segs).size).toBe(2)
    expect(segs.map(bg).every(Boolean)).toBe(true)
    expect(dots).toEqual(segs.map((style) => expect.stringContaining(bg(style))))
  })

  it('lights a task’s row while its segment of the bar is pointed at', async () => {
    await seed()
    const w = await mountAt('/?panel=day-review')
    const rows = () => w.findAll('[data-test="day-review-row"]')
    const seg = w.findAll('[data-test="day-review-seg"]')[1]

    await seg.trigger('mouseenter')
    expect(rows().map((r) => r.classes('active'))).toEqual([false, true])
    await seg.trigger('mouseleave')
    expect(rows().some((r) => r.classes('active'))).toBe(false)

    await rows()[0].trigger('mouseenter')
    expect(w.findAll('[data-test="day-review-seg"]')[0].classes('active')).toBe(true)
  })

  it('opens a task’s page from its row, keeping the panel and its day', async () => {
    const { build } = await seed()
    const w = await mountAt('/?panel=day-review&day=2026-12-03')
    await w.findAll('[data-test="day-review-open"]')[1].trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(`/task/${build.id}/edit`)
    expect(router.currentRoute.value.query).toEqual({ panel: 'day-review', day: '2026-12-03' })
  })

  it('shows the coding agents’ work on that day under the tasks', async () => {
    const { build } = await seed()
    const repo = (await getRepository()) as MemoryRepository
    const agentRow = {
      agent: 'claude-code',
      sessionId: 's1',
      projectId: null,
      model: 'unknown-model',
      startedAt: at(3, 9),
      lastAt: at(3, 10),
      turns: 3,
      inputTokens: 1_500,
      outputTokens: 500,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    }
    await repo.seedAgentWork([
      { ...agentRow, id: 'a1', day: '2026-12-03', taskId: build.id, workMs: 40 * 60_000 },
      { ...agentRow, id: 'a2', day: '2026-12-02', taskId: build.id, workMs: 10 * 60_000 },
    ])
    const w = await mountAt('/?panel=day-review')

    const agents = w.get('[data-test="day-review-agents"]')
    expect(agents.get('[data-test="day-review-agents-total"]').text()).toContain('0:40')
    expect(agents.get('[data-test="day-review-agent-task"]').text()).toBe('Build')
    expect(agents.get('[data-test="day-review-agent-line"]').text()).toContain('Claude Code: 0:40')

    await agents.get('[data-test="day-review-agent-task"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(`/task/${build.id}/edit`)
  })

  it('shows no agents section on a day without agent work', async () => {
    await seed()
    const w = await mountAt('/?panel=day-review')
    expect(w.find('[data-test="day-review-agents"]').exists()).toBe(false)
  })
})

/** The background colour in an inline style. */
function bg(style: string | undefined): string {
  return /background:\s*([^;]+)/.exec(style ?? '')?.[1].trim() ?? ''
}
