import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h, reactive, ref } from 'vue'
import { DONE_HOLD_MS } from '@/utils/doneTransition'
import { __resetIsPhone } from '@/composables/useIsPhone'
import TaskCard from '@/components/TaskCard.vue'
import { useTaskListKeys } from './useTaskListKeys'
import type { Task } from '@/domain/types'

// The tasks page's list as one Tab stop: real cards in two project groups and
// a done section, the composable on the element that holds them all.

function makeTask(id: string, over: Partial<Task> = {}): Task {
  return {
    id,
    projectId: 'p1',
    parentId: null,
    title: `Task ${id}`,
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

interface ListState {
  groups: Task[][]
  done: Task[]
  doneOpen: boolean
  running: Set<string>
}

let wrapper: VueWrapper | null = null
let events: string[] = []

function mountList(init: Partial<ListState> = {}) {
  const state = reactive<ListState>({
    groups: [[makeTask('a'), makeTask('b')], [makeTask('c')]],
    done: [makeTask('d', { done: true })],
    doneOpen: true,
    running: new Set<string>(),
    ...init,
  })
  const card = (t: Task) =>
    h(TaskCard, {
      key: t.id,
      task: t,
      color: '#3257e8',
      running: state.running.has(t.id),
      anyRunning: state.running.size > 0,
      totalMs: 0,
      onInfo: () => events.push(`info:${t.id}`),
      onStart: () => events.push(`start:${t.id}`),
      onStop: () => events.push(`stop:${t.id}`),
    })
  const Harness = defineComponent({
    setup() {
      const root = ref<HTMLElement | null>(null)
      useTaskListKeys(root)
      return () =>
        h('section', { ref: root }, [
          h('button', { id: 'outside' }, 'outside'),
          ...state.groups.map((g, i) => h('ul', { key: `g${i}` }, g.map(card))),
          h('details', { open: state.doneOpen }, [
            h('summary', 'Done'),
            h('ul', state.done.map(card)),
          ]),
          h('button', { id: 'after' }, 'after'),
        ])
    },
  })
  wrapper = mount(Harness, { attachTo: document.body })
  return state
}

const cardOf = (id: string) =>
  document.querySelector<HTMLElement>(`[data-task-card][data-task-id="${id}"]`)!
const tabStops = () =>
  [...document.querySelectorAll<HTMLElement>('[data-task-card][tabindex="0"]')].map(
    (el) => el.dataset.taskId,
  )

const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]'
/** What Tab walks through, in order (no positive tabindex is used). jsdom has no
 *  layout, so the hidden track-alongside is left out by its inline style. */
const tabOrder = () =>
  [...document.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) =>
      el.tabIndex >= 0 &&
      !(el as HTMLButtonElement).disabled &&
      el.style.visibility !== 'hidden' &&
      !el.closest('details:not([open]) > :not(summary)'),
  )
const tabbableIn = (id: string) => tabOrder().filter((el) => cardOf(id).contains(el))

function press(el: HTMLElement, key: string) {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  el.dispatchEvent(event)
  return event
}

/** Lets the watch and the MutationObserver run. */
async function settle() {
  await flushPromises()
  await flushPromises()
}

beforeEach(() => {
  setActivePinia(createPinia())
  __resetIsPhone()
  events = []
})
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
  vi.useRealTimers()
})

describe('useTaskListKeys', () => {
  it('only_one_card_is_a_tab_stop', async () => {
    mountList()
    await settle()

    expect(tabStops()).toEqual(['a'])
    for (const id of ['b', 'c', 'd']) expect(cardOf(id).getAttribute('tabindex')).toBe('-1')

    // the last focused card keeps the stop
    cardOf('c').focus()
    await settle()
    expect(tabStops()).toEqual(['c'])
    expect(cardOf('a').getAttribute('tabindex')).toBe('-1')
  })

  it('tab_walks_the_stop_card_and_its_controls_then_leaves_the_list', async () => {
    mountList({ groups: [[makeTask('a'), makeTask('b'), makeTask('c')]], done: [] })
    await settle()

    const order = tabOrder()
    expect(order[0].id).toBe('outside')
    expect(order[1]).toBe(cardOf('a'))
    const inner = order.slice(2, -2)
    expect(inner.length).toBeGreaterThan(0)
    for (const el of inner) expect(cardOf('a').contains(el)).toBe(true)
    // after the stop card's own controls: the rest of the page, no other card's
    expect(order.slice(-2).map((el) => el.id || el.tagName)).toEqual(['SUMMARY', 'after'])
    expect(tabbableIn('b')).toEqual([])
    expect(tabbableIn('c')).toEqual([])
  })

  it('the_tabbable_controls_move_with_the_stop', async () => {
    mountList({ groups: [[makeTask('a'), makeTask('b'), makeTask('c')]], done: [] })
    await settle()
    const inA = tabbableIn('a').length

    cardOf('a').focus()
    press(cardOf('a'), 'ArrowDown')
    await settle()
    expect(document.activeElement).toBe(cardOf('b'))
    expect(tabbableIn('a')).toEqual([])
    expect(tabbableIn('b')).toHaveLength(inA)
    expect(tabbableIn('c')).toEqual([])
  })

  it('a_control_redrawn_in_another_card_stays_out_of_the_tab_order', async () => {
    const state = mountList({ groups: [[makeTask('a'), makeTask('b')]], done: [] })
    await settle()
    // b starts running: its play becomes a stop, a new button
    state.running = new Set(['b'])
    await settle()
    expect(cardOf('b').querySelector('[data-test="stop"]')).not.toBeNull()
    expect(tabbableIn('b')).toEqual([])
  })

  it('a_control_in_another_card_still_works_by_mouse', async () => {
    mountList({ groups: [[makeTask('a'), makeTask('b'), makeTask('c')]], done: [] })
    await settle()
    const play = cardOf('c').querySelector<HTMLElement>('[data-test="start"]')!
    expect(play.getAttribute('tabindex')).toBe('-1')
    play.click()
    expect(events).toEqual(['start:c'])
  })

  it('arrows_move_between_cards_across_project_groups', async () => {
    mountList()
    await settle()
    cardOf('a').focus()

    expect(press(cardOf('a'), 'ArrowDown').defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(cardOf('b'))
    press(cardOf('b'), 'ArrowDown') // into the next project's group
    expect(document.activeElement).toBe(cardOf('c'))
    press(cardOf('c'), 'ArrowDown') // and on into the done section
    expect(document.activeElement).toBe(cardOf('d'))
    press(cardOf('d'), 'ArrowDown') // no wrap
    expect(document.activeElement).toBe(cardOf('d'))
    expect(press(cardOf('d'), 'ArrowUp').defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(cardOf('c'))
    press(cardOf('a'), 'ArrowUp')
    await settle()
    expect(tabStops()).toEqual(['c'])
  })

  it('home_and_end_jump', async () => {
    mountList()
    await settle()
    cardOf('b').focus()

    expect(press(cardOf('b'), 'End').defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(cardOf('d'))
    expect(press(cardOf('d'), 'Home').defaultPrevented).toBe(true)
    expect(document.activeElement).toBe(cardOf('a'))
  })

  it('enter_opens_the_card', async () => {
    mountList()
    await settle()

    expect(press(cardOf('b'), 'Enter').defaultPrevented).toBe(true)
    expect(events).toEqual(['info:b'])

    // Enter on one of the card's own controls is that control's, not the card's
    press(cardOf('b').querySelector<HTMLElement>('[data-test="done"]')!, 'Enter')
    expect(events).toEqual(['info:b'])
  })

  it('space_starts_and_stops_a_timed_card', async () => {
    const state = mountList({
      groups: [[makeTask('a'), makeTask('t', { taskType: 'todo' })]],
    })
    await settle()

    expect(press(cardOf('a'), ' ').defaultPrevented).toBe(true)
    expect(events).toEqual(['start:a'])

    state.running = new Set(['a'])
    await settle()
    press(cardOf('a'), ' ')
    expect(events).toEqual(['start:a', 'stop:a'])

    // a to-do holds no time: Space does nothing to it
    press(cardOf('t'), ' ')
    expect(events).toEqual(['start:a', 'stop:a'])
  })

  it('space_in_the_rename_field_types_a_space', async () => {
    mountList()
    await settle()
    cardOf('a').focus()
    press(cardOf('a'), 'F2')
    await settle()
    const editor = cardOf('a').querySelector<HTMLTextAreaElement>('[data-test="edit-title"]')!
    expect(editor).not.toBeNull()

    expect(press(editor, ' ').defaultPrevented).toBe(false)
    expect(press(editor, 'ArrowDown').defaultPrevented).toBe(false)
    expect(press(editor, 'Home').defaultPrevented).toBe(false)
    press(editor, 'Enter')
    expect(events).toEqual([])
  })

  it('a_removed_focused_card_hands_focus_to_its_neighbour', async () => {
    const state = mountList()
    await settle()

    // filtered away: the next card takes the focus
    cardOf('b').focus()
    state.groups = [[makeTask('a')], [makeTask('c')]]
    await settle()
    expect(document.activeElement).toBe(cardOf('c'))
    expect(tabStops()).toEqual(['c'])

    // the last one goes: the one before it takes over
    cardOf('d').focus()
    state.done = []
    await settle()
    expect(document.activeElement).toBe(cardOf('c'))
    expect(tabStops()).toEqual(['c'])
  })

  it('a card marked done hands the focus on as it folds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    mountList()
    await settle()
    const doneLane = cardOf('a').querySelector<HTMLElement>('[data-test="done"]')!
    doneLane.focus()
    doneLane.click()
    vi.advanceTimersByTime(DONE_HOLD_MS)
    await settle()

    expect(cardOf('a').classList).toContain('folding')
    expect(document.activeElement).toBe(cardOf('b'))
    expect(tabStops()).toEqual(['b'])
  })

  it('the_tab_stop_survives_filtering_and_folding', async () => {
    const state = mountList()
    await settle()
    cardOf('d').focus()
    // the focus goes elsewhere; the done card keeps the stop
    document.querySelector<HTMLElement>('#outside')!.focus()
    await settle()
    expect(tabStops()).toEqual(['d'])

    // the done section folds shut: its cards cannot be reached
    state.doneOpen = false
    await settle()
    expect(tabStops()).toEqual(['c'])
    expect(cardOf('d').getAttribute('tabindex')).toBe('-1')
    // the focus stays where the user put it
    expect(document.activeElement?.id).toBe('outside')

    // a filter that matches nothing, then everything again
    state.groups = []
    await settle()
    expect(tabStops()).toEqual([])
    state.groups = [[makeTask('a'), makeTask('b')]]
    await settle()
    expect(tabStops()).toEqual(['a'])

    // a group head folds its children away (they leave the DOM)
    cardOf('b').focus()
    await settle()
    state.groups = [[makeTask('a')]]
    await settle()
    expect(tabStops()).toEqual(['a'])
    expect(document.activeElement).toBe(cardOf('a'))
  })
})
