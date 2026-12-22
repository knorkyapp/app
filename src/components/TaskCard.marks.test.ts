import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { __resetIsPhone, PHONE_MAX_WIDTH } from '@/composables/useIsPhone'
import TaskCard from './TaskCard.vue'
import type { Task } from '@/domain/types'
import { localDay } from '@/utils/dueDate'
import { useSettingsStore } from '@/stores/settings'

// The star (Important) and the sun (My Day) on a task card: a pill under the
// title when set, buttons over the title's end on hover, and on a phone a
// strip that the card's ⋯ opens over the title.

const setStarred = vi.fn(async () => true)
const setOnMyDay = vi.fn(async () => true)
vi.mock('@/composables/useTaskMarks', () => ({ useTaskMarks: () => ({ setStarred, setOnMyDay }) }))

const TODAY = localDay()

function makeTask(over: Partial<Task> = {}): Task {
  return {
    id: 't1',
    projectId: 'p1',
    parentId: null,
    title: 'Build',
    estimateMinutes: null,
    billable: true,
    done: false,
    taskType: 'timed',
    dueDate: null,
    starred: false,
    myDay: null,
    tagIds: [],
    sortOrder: 0,
    hourlyRateCents: null,
    createdAt: '2026-06-09T10:00:00.000Z',
    updatedAt: '2026-06-09T10:00:00.000Z',
    deletedAt: null,
    ...over,
  }
}

const mounted: VueWrapper[] = []
function mountCard(props: Partial<InstanceType<typeof TaskCard>['$props']> = {}) {
  const w = mount(TaskCard, {
    attachTo: document.body,
    props: {
      task: makeTask(),
      color: '#3257e8',
      running: false,
      anyRunning: false,
      totalMs: 0,
      ...props,
    },
  })
  mounted.push(w)
  return w
}

const labels = (w: VueWrapper, sel: string) =>
  w.findAll(`${sel} [aria-label]`).map((b) => b.attributes('aria-label'))

beforeEach(() => {
  setActivePinia(createPinia())
  setStarred.mockClear()
  setOnMyDay.mockClear()
})
afterEach(() => {
  while (mounted.length) mounted.pop()!.unmount()
})

describe('the marks under the title', () => {
  it('shows a starred timed task on today in one pill: star and sun', () => {
    const w = mountCard({ task: makeTask({ starred: true, myDay: TODAY }) })
    expect(labels(w, '[data-test="task-marks"]')).toEqual(['Important', 'On My Day'])
  })

  it('shows nothing for a task without marks, or on an earlier day', () => {
    const w = mountCard({ task: makeTask({ myDay: '2000-01-01' }) })
    expect(w.find('[data-test="task-marks"]').exists()).toBe(false)
  })

  it('leaves a to-do’s star to its lane, and shows its sun', () => {
    const w = mountCard({ task: makeTask({ taskType: 'todo', starred: true, myDay: TODAY }) })
    expect(labels(w, '[data-test="task-marks"]')).toEqual(['On My Day'])
  })
})

describe('with My Day hidden in the settings', () => {
  it('shows no sun, offers none and ignores D, and keeps the star', async () => {
    useSettingsStore().showMyDay = false
    const w = mountCard({ task: makeTask({ starred: true, myDay: TODAY }) })
    expect(labels(w, '[data-test="task-marks"]')).toEqual(['Important'])
    expect(w.find('[data-test="mark-sun"]').exists()).toBe(false)
    expect(w.find('[data-test="mark-star"]').exists()).toBe(true)
    await w.get('[data-test="task-card"]').trigger('keydown', { key: 'd' })
    expect(setOnMyDay).not.toHaveBeenCalled()
  })
})

describe('on a wider screen', () => {
  it('offers the star and the sun over the title’s end, and sets them', async () => {
    const w = mountCard()
    expect(w.find('[data-test="card-more"]').exists()).toBe(false)
    expect(w.find('[data-test="track-alongside"]').exists()).toBe(true)
    await w.get('[data-test="hover-marks"] [data-test="mark-star"]').trigger('click')
    expect(setStarred).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }), true)
    await w.get('[data-test="hover-marks"] [data-test="mark-sun"]').trigger('click')
    expect(setOnMyDay).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }), true, TODAY)
  })

  it('offers a to-do only the sun, and the My Day page only the star', () => {
    const todo = mountCard({ task: makeTask({ taskType: 'todo' }) })
    expect(todo.find('[data-test="mark-star"]').exists()).toBe(false)
    expect(todo.find('[data-test="mark-sun"]').exists()).toBe(true)
    const onMyDayPage = mountCard({ myDayButton: true })
    expect(onMyDayPage.find('[data-test="mark-sun"]').exists()).toBe(false)
  })

  it('stars with S and puts on today with D, on the card itself', async () => {
    const w = mountCard({ task: makeTask({ starred: true, myDay: TODAY }) })
    await w.get('[data-test="task-card"]').trigger('keydown', { key: 's' })
    expect(setStarred).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }), false)
    await w.get('[data-test="task-card"]').trigger('keydown', { key: 'd' })
    expect(setOnMyDay).toHaveBeenCalledWith(expect.objectContaining({ id: 't1' }), false, TODAY)
  })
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

  it('puts ⋯ where + was, with no buttons over the title', () => {
    const w = mountCard({ anyRunning: true })
    expect(w.find('[data-test="card-more"]').exists()).toBe(true)
    expect(w.find('[data-test="track-alongside"]').exists()).toBe(false)
    expect(w.find('[data-test="hover-marks"]').exists()).toBe(false)
  })

  it('opens a strip over the title with +, star and sun, and ⋯ closes it', async () => {
    const w = mountCard({ anyRunning: true })
    await w.get('[data-test="card-more"]').trigger('click')
    const strip = w.get('[data-test="card-strip"]')
    expect(strip.find('[data-test="strip-alongside"]').exists()).toBe(true)
    expect(strip.find('[data-test="mark-star"]').exists()).toBe(true)
    expect(strip.find('[data-test="mark-sun"]').exists()).toBe(true)
    expect(w.get('[data-test="card-more"]').attributes('aria-expanded')).toBe('true')

    await strip.get('[data-test="strip-alongside"]').trigger('click')
    expect(w.emitted('trackAlongside')).toEqual([['t1']])
    await strip.get('[data-test="mark-star"]').trigger('click')
    expect(setStarred).toHaveBeenCalled()
    expect(w.find('[data-test="card-strip"]').exists()).toBe(true) // stays for the next mark

    await w.get('[data-test="card-more"]').trigger('click')
    expect(w.find('[data-test="card-strip"]').exists()).toBe(false)
  })

  it('covers the working time too while open, and gives it back once closed', async () => {
    const w = mount(TaskCard, {
      attachTo: document.body,
      props: { task: makeTask(), color: '#3257e8', running: false, anyRunning: false, totalMs: 0 },
      global: { stubs: { transition: false } }, // the real one: its hooks hide the time
    })
    mounted.push(w)
    const time = () => w.get('[data-test="task-total"]').isVisible()
    expect(time()).toBe(true)
    await w.get('[data-test="card-more"]').trigger('click')
    await new Promise((r) => setTimeout(r, 50))
    expect(time()).toBe(false)
    await w.get('[data-test="card-more"]').trigger('click')
    await new Promise((r) => setTimeout(r, 50))
    await flushPromises()
    expect(time()).toBe(true)
  })

  it('keeps one strip open at a time, and closes it on a tap outside or Escape', async () => {
    const a = mountCard({ task: makeTask({ id: 'a' }) })
    const b = mountCard({ task: makeTask({ id: 'b' }) })
    await a.get('[data-test="card-more"]').trigger('click')
    await b.get('[data-test="card-more"]').trigger('click')
    expect(a.find('[data-test="card-strip"]').exists()).toBe(false)
    expect(b.find('[data-test="card-strip"]').exists()).toBe(true)

    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await flushPromises()
    expect(b.find('[data-test="card-strip"]').exists()).toBe(false)

    await b.get('[data-test="card-more"]').trigger('click')
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(b.find('[data-test="card-strip"]').exists()).toBe(false)
  })

  it('gives a to-do only the sun in its strip, and no ⋯ on the My Day page', async () => {
    const todo = mountCard({ task: makeTask({ taskType: 'todo' }) })
    await todo.get('[data-test="card-more"]').trigger('click')
    expect(todo.find('[data-test="card-strip"] [data-test="mark-star"]').exists()).toBe(false)
    expect(todo.find('[data-test="card-strip"] [data-test="mark-sun"]').exists()).toBe(true)
    const onMyDayPage = mountCard({ task: makeTask({ taskType: 'todo' }), myDayButton: true })
    expect(onMyDayPage.find('[data-test="card-more"]').exists()).toBe(false)
  })
})
