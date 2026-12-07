import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { DONE_FOLD_MS, DONE_HOLD_MS } from '@/utils/doneTransition'
import { __resetIsPhone, PHONE_MAX_WIDTH } from '@/composables/useIsPhone'
import { drag } from '@/composables/testing/pointer'
import TaskCard from './TaskCard.vue'
import type { Tag, Task } from '@/domain/types'
import type { TaskLink } from '@/storage/Repository'
import { localDay } from '@/utils/dueDate'

beforeEach(() => setActivePinia(createPinia()))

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
    notes: '',
    tagIds: [],
    sortOrder: 0,
    hourlyRateCents: null,
    createdAt: '2026-06-09T10:00:00.000Z',
    updatedAt: '2026-06-09T10:00:00.000Z',
    deletedAt: null,
    ...over,
  }
}

function makeTag(over: Partial<Tag> = {}): Tag {
  return {
    id: 'tag1',
    workspaceId: 'w1',
    name: 'Urgent',
    color: '#d23b3b',
    archived: false,
    createdAt: '2026-06-09T10:00:00.000Z',
    updatedAt: '2026-06-09T10:00:00.000Z',
    deletedAt: null,
    ...over,
  }
}

function mountCard(props: Partial<InstanceType<typeof TaskCard>['$props']> = {}) {
  return mount(TaskCard, {
    props: {
      task: makeTask(),
      color: '#3257e8',
      running: false,
      anyRunning: false,
      totalMs: 0,
      ...props,
    },
  })
}

describe('TaskCard transport button', () => {
  it('names the task it starts and stops', () => {
    const idle = mountCard({ task: makeTask({ title: 'Write report' }) })
    expect(idle.get('[data-test="start"]').attributes('aria-label')).toContain('Write report')
    const busy = mountCard({ task: makeTask({ title: 'Write report' }), running: true })
    expect(busy.get('[data-test="stop"]').attributes('aria-label')).toContain('Write report')
  })
})

describe('TaskCard tags', () => {
  it('shows a chip per tag the task carries', () => {
    const wrapper = mountCard({
      task: makeTask({ tagIds: ['tag1', 'tag2'] }),
      tags: [makeTag(), makeTag({ id: 'tag2', name: 'Later', color: '#0ea5e9' })],
    })

    const chips = wrapper.findAll('[data-test="task-tag"]')
    expect(chips).toHaveLength(2)
    expect(chips.map((c) => c.text())).toEqual(['Urgent', 'Later'])
  })

  // the colour is the only thing telling two tags apart at this size
  it('tints each chip with its own tag colour', () => {
    const wrapper = mountCard({ tags: [makeTag()] })
    expect(wrapper.find('[data-test="task-tag"]').attributes('style')).toContain('#d23b3b')
  })

  it('renders no chips when the task has no tags', () => {
    const wrapper = mountCard()
    expect(wrapper.findAll('[data-test="task-tag"]')).toHaveLength(0)
    // no empty meta line: the title sits in the middle of the card instead (the
    // card's height is fixed either way)
    expect(wrapper.find('[data-test="task-meta"]').exists()).toBe(false)
  })
})

describe('TaskCard linked issues', () => {
  function makeLink(id: string, identifier: string): TaskLink {
    return {
      id,
      taskId: 't1',
      source: 'linear',
      externalId: `ext-${id}`,
      identifier,
      url: `https://linear.app/acme/issue/${identifier}`,
      linkedAt: '2026-06-09T10:00:00.000Z',
      status: null,
      statusName: null,
    }
  }

  it('shows a badge per linked issue, in the order linked', () => {
    const wrapper = mountCard({
      issues: [makeLink('l1', 'ENG-1'), makeLink('l2', 'ENG-2'), makeLink('l3', 'ENG-3')],
    })
    const badges = wrapper.findAll('[data-test="task-link-badge"]')
    expect(badges.map((b) => b.text())).toEqual(['ENG-1', 'ENG-2', 'ENG-3'])
  })

  it('shows no badge and no meta line without links', () => {
    const wrapper = mountCard({ issues: [] })
    expect(wrapper.findAll('[data-test="task-link-badge"]')).toHaveLength(0)
    expect(wrapper.find('[data-test="task-meta"]').exists()).toBe(false)
  })
})

describe('TaskCard leaving the list', () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))
  afterEach(() => vi.useRealTimers())

  it('holds after the done click, then folds, and only then tells the host', async () => {
    const wrapper = mountCard()
    await wrapper.find('[data-test="done"]').trigger('click')

    // the hold: ticked, but still standing and not yet reported
    const card = wrapper.find('[data-test="task-card"]')
    expect(card.classes()).toContain('leaving')
    expect(card.classes()).not.toContain('folding')
    expect(wrapper.emitted('toggle-done')).toBeUndefined()

    await vi.advanceTimersByTimeAsync(DONE_HOLD_MS)
    expect(card.classes()).toContain('folding')
    expect(wrapper.emitted('toggle-done')).toBeUndefined()

    await vi.advanceTimersByTimeAsync(DONE_FOLD_MS)
    expect(wrapper.emitted('toggle-done')).toHaveLength(1)
  })

  it('a second click during the hold takes it back', async () => {
    const wrapper = mountCard()
    await wrapper.find('[data-test="done"]').trigger('click')
    await vi.advanceTimersByTimeAsync(DONE_HOLD_MS / 2)
    await wrapper.find('[data-test="done"]').trigger('click')

    const card = wrapper.find('[data-test="task-card"]')
    expect(card.classes()).not.toContain('leaving')
    await vi.advanceTimersByTimeAsync(DONE_HOLD_MS + DONE_FOLD_MS)
    expect(wrapper.emitted('toggle-done')).toBeUndefined()
  })

  it('stands back up once the host has flipped the task', async () => {
    const wrapper = mountCard()
    await wrapper.find('[data-test="done"]').trigger('click')
    await vi.advanceTimersByTimeAsync(DONE_HOLD_MS + DONE_FOLD_MS)
    expect(wrapper.emitted('toggle-done')).toHaveLength(1)

    await wrapper.setProps({ task: makeTask({ done: true }) })
    const card = wrapper.find('[data-test="task-card"]')
    expect(card.classes()).not.toContain('leaving')
    expect(card.classes()).not.toContain('folding')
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

describe('TaskCard title click', () => {
  beforeEach(() => __resetIsPhone())
  afterEach(() => {
    vi.unstubAllGlobals()
    __resetIsPhone()
  })

  it('on a wide screen, opens the info panel like the rest of the card', async () => {
    fakeScreen(false)
    const wrapper = mountCard()

    await wrapper.find('[data-test="task-title"]').trigger('click')

    expect(wrapper.find('[data-test="edit-title"]').exists()).toBe(false)
    expect(wrapper.emitted('info')).toHaveLength(1)
  })

  it('renames from the pencil, without opening the info panel', async () => {
    fakeScreen(false)
    const wrapper = mountCard()

    await wrapper.find('[data-test="rename-task"]').trigger('click')

    expect(wrapper.find('[data-test="edit-title"]').exists()).toBe(true)
    expect(wrapper.emitted('info')).toBeUndefined()
  })

  it('renames on F2 while the focus is in the card', async () => {
    fakeScreen(false)
    const wrapper = mountCard()

    await wrapper.find('[data-test="rename-task"]').trigger('keydown', { key: 'F2' })

    const editor = wrapper.find('[data-test="edit-title"]')
    expect(editor.exists()).toBe(true)
    expect((editor.element as HTMLTextAreaElement).value).toBe('Build')
  })

  it('on a phone, offers no pencil and no F2: the info panel renames', async () => {
    fakeScreen(true)
    const wrapper = mountCard()
    expect(wrapper.find('[data-test="rename-task"]').exists()).toBe(false)

    await wrapper.find('[data-test="task-card"]').trigger('keydown', { key: 'F2' })
    expect(wrapper.find('[data-test="edit-title"]').exists()).toBe(false)

    await wrapper.find('[data-test="task-title"]').trigger('click')
    expect(wrapper.emitted('info')).toHaveLength(1)
  })
})

describe('TaskCard time click', () => {
  beforeEach(() => __resetIsPhone())
  afterEach(() => {
    vi.unstubAllGlobals()
    __resetIsPhone()
  })

  it('on a wide screen, opens the time editor', async () => {
    fakeScreen(false)
    const wrapper = mountCard({ totalMs: 60_000 })
    const total = wrapper.find('[data-test="task-total"]')
    expect(total.element.tagName).toBe('BUTTON')

    await total.trigger('click')

    expect(wrapper.emitted('edit-time')).toHaveLength(1)
    expect(wrapper.emitted('info')).toBeUndefined()
  })

  it('on a phone, is plain text: a tap opens the drawer, which edits the time', async () => {
    fakeScreen(true)
    const wrapper = mountCard({ totalMs: 60_000 })
    const total = wrapper.find('[data-test="task-total"]')
    expect(total.element.tagName).toBe('SPAN')
    expect(total.text()).toContain('1m')

    await total.trigger('click')

    expect(wrapper.emitted('edit-time')).toBeUndefined()
    expect(wrapper.emitted('info')).toHaveLength(1)
  })
})

describe('TaskCard swipes', () => {
  beforeEach(() => {
    __resetIsPhone()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    __resetIsPhone()
  })

  async function swipeCard(wrapper: ReturnType<typeof mountCard>, dx: number) {
    await flushPromises() // the swipe listeners bind once the card is there
    drag(
      wrapper.find('[data-test="task-title"]').element,
      { x: 200 },
      {
        x: 200 + dx,
      },
    )
    await flushPromises()
  }

  it('on a phone, a swipe left tracks the task alongside, as the plus does', async () => {
    fakeScreen(true)
    const wrapper = mountCard({ anyRunning: true })

    await swipeCard(wrapper, -120)

    expect(wrapper.emitted('trackAlongside')).toEqual([['t1']])
    expect(wrapper.emitted('info')).toBeUndefined() // the swipe is not also a tap
  })

  it('a running task has nothing to add: a swipe left does nothing', async () => {
    fakeScreen(true)
    const wrapper = mountCard({ running: true, anyRunning: true })

    await swipeCard(wrapper, -120)

    expect(wrapper.emitted('trackAlongside')).toBeUndefined()
  })

  it('on a phone, a swipe right marks it done, with the same hold as the done lane', async () => {
    fakeScreen(true)
    const wrapper = mountCard()

    await swipeCard(wrapper, 120)

    expect(wrapper.find('[data-test="task-card"]').classes()).toContain('leaving')
    await vi.advanceTimersByTimeAsync(DONE_HOLD_MS + DONE_FOLD_MS)
    expect(wrapper.emitted('toggle-done')).toHaveLength(1)
  })

  it('a short drag is not a swipe', async () => {
    fakeScreen(true)
    const wrapper = mountCard({ anyRunning: true })

    await swipeCard(wrapper, -30)

    expect(wrapper.emitted('trackAlongside')).toBeUndefined()
  })

  it('on a wide screen, the card does not swipe', async () => {
    fakeScreen(false)
    const wrapper = mountCard({ anyRunning: true })

    await swipeCard(wrapper, -120)
    await swipeCard(wrapper, 120)

    expect(wrapper.emitted('trackAlongside')).toBeUndefined()
    expect(wrapper.find('[data-test="task-card"]').classes()).not.toContain('leaving')
  })
})

describe('TaskCard of a to-do', () => {
  beforeEach(() => {
    __resetIsPhone()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    __resetIsPhone()
  })

  const todo = (over: Partial<Task> = {}) => makeTask({ taskType: 'todo', ...over })

  it('todo card has no play, alongside or total', () => {
    const wrapper = mountCard({ task: todo(), anyRunning: true, totalMs: 60_000 })

    expect(wrapper.find('[data-test="start"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="stop"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="track-alongside"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="task-total"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="done"]').exists()).toBe(true) // still ticks off
  })

  it('shows the task number as #12, named "Task 12" for a screen reader', () => {
    const wrapper = mountCard({ task: todo({ number: 12 }) })
    const label = wrapper.get('.task-number')
    expect(label.text()).toContain('#12')
    expect(label.text()).toContain('Task 12')
  })

  it('puts the number first on the line under the title, before the pill and the tags', () => {
    const wrapper = mountCard({
      task: todo({ number: 12, myDay: localDay(new Date()) }),
      tags: [{ id: 'g1', name: 'Haus', color: '#1f9d57' } as Tag],
    })
    const meta = wrapper.get('[data-test="task-meta"]')
    expect(meta.element.firstElementChild?.classList.contains('task-number')).toBe(true)
    expect(meta.find('[data-test="task-tag"]').exists()).toBe(true)
  })

  it('a number alone still opens the line under the title', () => {
    const wrapper = mountCard({ task: todo({ number: 3 }) })
    expect(wrapper.get('[data-test="task-meta"] .task-number').text()).toContain('#3')
  })

  it('shows no number while the server has not assigned one', () => {
    const nulled = mountCard({ task: todo({ number: null }) })
    expect(nulled.find('.task-number').exists()).toBe(false)
    expect(mountCard({ task: todo() }).find('.task-number').exists()).toBe(false)
  })

  it('a timed task shows no number', () => {
    const wrapper = mountCard({ task: makeTask({ number: 12 }) })
    expect(wrapper.find('.task-number').exists()).toBe(false)
  })

  it('a type the app does not know gets no play either', () => {
    const wrapper = mountCard({ task: todo({ taskType: 'later-kind' }) })
    expect(wrapper.find('[data-test="start"]').exists()).toBe(false)
  })

  it('a timed card keeps its play and total', () => {
    const wrapper = mountCard()
    expect(wrapper.find('[data-test="start"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="task-total"]').exists()).toBe(true)
  })

  it('done todo card has no play', () => {
    const wrapper = mountCard({ task: todo({ done: true }) })

    expect(wrapper.find('[data-test="start"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="done"]').exists()).toBe(true) // reopening stays
  })

  it('group lane shows for a to-do head with a timed child', () => {
    const wrapper = mountCard({ task: todo(), childCount: 1, groupTimed: true })
    expect(wrapper.find('[data-test="start-group"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="start"]').exists()).toBe(false) // its own play stays away
  })

  it('group lane hidden for a group of only to-dos', () => {
    const wrapper = mountCard({ task: todo(), childCount: 2, groupTimed: false })
    expect(wrapper.find('[data-test="start-group"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="stop-group"]').exists()).toBe(false)
  })

  it('swipe does nothing on a todo', async () => {
    fakeScreen(true)
    const wrapper = mountCard({ task: todo(), anyRunning: true })
    await flushPromises()
    drag(wrapper.find('[data-test="task-title"]').element, { x: 200 }, { x: 80 })
    await flushPromises()

    expect(wrapper.emitted('trackAlongside')).toBeUndefined()
    expect(wrapper.find('.swipe-hint.alongside').exists()).toBe(false)
  })
})

describe('TaskCard focus ring', () => {
  // jsdom computes no scoped styles, so the rule is read from the card's
  // shared styles (task/cardBase.css)
  it('draws the keyboard focus with the shared focus-ring token', () => {
    const { readFileSync } = (
      globalThis as unknown as {
        process: { getBuiltinModule(id: 'node:fs'): { readFileSync(p: string, e: 'utf8'): string } }
      }
    ).process.getBuiltinModule('node:fs')
    const css = readFileSync('src/components/task/cardBase.css', 'utf8')
    const rule = /\.task:focus-visible\s*\{([^}]*)\}/.exec(css)?.[1] ?? ''
    expect(rule).toContain('var(--focus-ring)')
  })
})

describe('TaskCard name for a screen reader', () => {
  it('names the card by its title, and says when it runs or is done', async () => {
    const wrapper = mountCard()
    const card = () => wrapper.find('[data-test="task-card"]')
    expect(card().attributes('data-task-card')).toBeDefined()
    expect(card().attributes('aria-label')).toBe('Build')

    await wrapper.setProps({ running: true })
    expect(card().attributes('aria-label')).toBe('Build, running')

    await wrapper.setProps({ running: false, task: makeTask({ done: true }) })
    expect(card().attributes('aria-label')).toBe('Build, done')
  })

  it('names an untitled task as unnamed rather than leaving it nameless', async () => {
    const wrapper = mountCard({ task: makeTask({ title: '  ' }) })
    const card = () => wrapper.find('[data-test="task-card"]')
    expect(card().attributes('aria-label')).toBe('(unnamed task)')
    await wrapper.setProps({ running: true })
    expect(card().attributes('aria-label')).toBe('(unnamed task), running')
  })
})

describe('TaskCard due date', () => {
  it('shows the due date on the line under the title, and nothing without one', () => {
    const dated = mountCard({ task: makeTask({ dueDate: localDay() }) })
    expect(dated.find('[data-test="task-due"]').text()).toBe('Due today')
    expect(mountCard().find('[data-test="task-due"]').exists()).toBe(false)
  })
})
