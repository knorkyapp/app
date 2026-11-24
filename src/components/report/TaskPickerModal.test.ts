import { describe, it, expect, beforeEach } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { useTasksStore } from '@/stores/tasks'
import { useProjectsStore } from '@/stores/projects'
import { useClientsStore } from '@/stores/clients'
import { i18n } from '@/i18n'
import TaskPickerModal from './TaskPickerModal.vue'
import {
  cleanUpAfterEach,
  mountAttached,
  pressEscape,
  pressTab,
  settle,
} from '@/components/ui/dialogTesting'

cleanUpAfterEach()
import type { Client, Project, Task } from '@/domain/types'

function task(id: string, title: string, done = false): Task {
  return {
    id,
    projectId: 'p1',
    parentId: null,
    title,
    estimateMinutes: null,
    billable: true,
    done,
    taskType: 'timed',
    dueDate: null,
    starred: false,
    myDay: null,
    notes: '',
    tagIds: [] as string[],
    sortOrder: 0,
    hourlyRateCents: null,
    createdAt: '',
    updatedAt: '',
    deletedAt: null,
  }
}

const fixtureClient = {
  id: 'c1',
  workspaceId: 'w1',
  name: 'Acme',
  color: '#3257e8',
  icon: '',
  hourlyRateCents: null,
  currency: 'EUR',
  lexwareContactId: null,
  sevdeskContactId: null,
  easybillCustomerId: null,
  taxType: 'net',
  taxRatePercentage: 19,
  goals: [],
  archived: false,
  createdAt: '',
  updatedAt: '',
  deletedAt: null,
} as Client

const fixtureProject = {
  id: 'p1',
  workspaceId: 'w1',
  clientId: 'c1',
  name: 'Website',
  color: '#1f9d57',
  hourlyRateCents: null,
  archived: false,
  createdAt: '',
  updatedAt: '',
  deletedAt: null,
} as Project

// "Archive" is done and declared in the middle, so the active-first sort has to
// actually move it to the end — insertion order alone would not put it there.
const tasks = [task('t1', 'Build login'), task('t2', 'Deploy'), task('t3', 'Archive', true)]

function seed(): Pinia {
  const pinia = createPinia()
  setActivePinia(pinia)
  useClientsStore().lookup = new Map([[fixtureClient.id, fixtureClient]])
  useProjectsStore().lookup = new Map([[fixtureProject.id, fixtureProject]])
  useTasksStore().lookup = new Map(tasks.map((t) => [t.id, t]))
  return pinia
}

async function mountPicker(selectedIds: string[] = []) {
  const pinia = seed()
  const wrapper = mountAttached(TaskPickerModal, {
    props: { selectedIds },
    global: { plugins: [pinia] },
  })
  await flushPromises()
  return wrapper
}

const titles = (w: Awaited<ReturnType<typeof mountPicker>>) =>
  w.findAll('[data-test="task-picker-result"]').map((r) => r.text())

describe('TaskPickerModal', () => {
  beforeEach(() => setActivePinia(createPinia()))

  // The search field is named for what it holds, and the browser offers no
  // earlier entries over the results.
  it('names its search field and turns the browser autocomplete off', async () => {
    await mountPicker()
    const input = document.querySelector('[data-test="task-picker-input"]')
    expect(input?.getAttribute('name')).toBe('task-picker-search')
    expect(input?.getAttribute('autocomplete')).toBe('off')
  })

  it('lists tasks before anything is typed, so it opens browsable', async () => {
    const wrapper = await mountPicker()
    expect(wrapper.findAll('[data-test="task-picker-result"]')).toHaveLength(3)
  })

  it('sorts done tasks last', async () => {
    const wrapper = await mountPicker()
    expect(titles(wrapper).at(-1)).toContain('Archive')
  })

  it('shows each task with its client and project for disambiguation', async () => {
    const wrapper = await mountPicker()
    expect(titles(wrapper)[0]).toContain('Acme · Website')
  })

  it('emits the id and closes when a result is clicked', async () => {
    const wrapper = await mountPicker()
    await wrapper.findAll('[data-test="task-picker-result"]')[1].trigger('click')

    expect(wrapper.emitted('select')?.[0]).toEqual(['t2'])
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('picks the highlighted result on Enter, not always the first', async () => {
    const wrapper = await mountPicker()
    const input = wrapper.find('[data-test="task-picker-input"]')

    await input.trigger('keydown', { key: 'ArrowDown' })
    await input.trigger('keydown', { key: 'Enter' })

    expect(wrapper.emitted('select')?.[0]).toEqual(['t2'])
  })

  it('clamps the highlight at the ends rather than wrapping', async () => {
    const wrapper = await mountPicker()
    const input = wrapper.find('[data-test="task-picker-input"]')

    // already at the top; ArrowUp must not jump to the bottom of the list
    await input.trigger('keydown', { key: 'ArrowUp' })
    await input.trigger('keydown', { key: 'Enter' })

    expect(wrapper.emitted('select')?.[0]).toEqual(['t1'])
  })

  it('resets the highlight when the query changes', async () => {
    const wrapper = await mountPicker()
    const input = wrapper.find('[data-test="task-picker-input"]')

    await input.trigger('keydown', { key: 'ArrowDown' }) // highlight index 1
    // "e" matches Deploy and Archive but not "Build login", so the result set
    // shrinks to two: Deploy (active) first, Archive (done) second.
    await input.setValue('e')
    await flushPromises()
    await input.trigger('keydown', { key: 'Enter' })

    // With the reset, Enter takes index 0 = Deploy. Without it the stale
    // index 1 would pick Archive instead.
    expect(wrapper.emitted('select')?.[0]).toEqual(['t2'])
  })

  it('closes on Escape and on a scrim click', async () => {
    const onEscape = await mountPicker()
    pressEscape(onEscape.get('[data-test="task-picker-input"]').element)
    await settle()
    expect(onEscape.emitted('close')).toHaveLength(1)
    onEscape.unmount()

    const onScrim = await mountPicker()
    await onScrim.find('[data-test="task-picker"]').trigger('click')
    expect(onScrim.emitted('close')).toHaveLength(1)
  })

  it('says so when everything is already picked, rather than showing a blank box', async () => {
    const wrapper = await mountPicker(['t1', 't2', 't3'])
    expect(wrapper.findAll('[data-test="task-picker-result"]')).toHaveLength(0)
    expect(wrapper.find('[data-test="task-picker-empty"]').text()).toContain('No tasks left')
  })

  it('distinguishes "no match" from "nothing left to pick"', async () => {
    const wrapper = await mountPicker()
    await wrapper.find('[data-test="task-picker-input"]').setValue('zzzz')
    await flushPromises()
    expect(wrapper.find('[data-test="task-picker-empty"]').text()).toContain('No task matches')
  })

  it('says there are no tasks yet when there is nothing to pick from at all', async () => {
    const wrapper = await mountPicker()
    useTasksStore().lookup = new Map()
    await flushPromises()
    expect(wrapper.find('[data-test="task-picker-empty"]').text()).toBe('No tasks yet.')
  })

  it('says it in German', async () => {
    i18n.global.locale.value = 'de'
    try {
      const wrapper = await mountPicker()
      useTasksStore().lookup = new Map()
      await flushPromises()
      expect(wrapper.find('[data-test="task-picker-empty"]').text()).toBe('Noch keine Aufgaben.')
    } finally {
      i18n.global.locale.value = 'en'
    }
  })
})

describe('TaskPickerModal, keyboard', () => {
  async function openFrom(opener: HTMLElement) {
    document.body.appendChild(opener)
    opener.focus()
    const wrapper = await mountPicker()
    await settle()
    return wrapper
  }

  it('is a dialog named by its title, with the cursor in the search field', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const dlg = document.querySelector('[role="dialog"]')!
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent).toBe(
      i18n.global.t('report.taskPicker.title'),
    )
    expect(document.activeElement).toBe(wrapper.get('[data-test="task-picker-input"]').element)
  })

  it('keeps Tab inside: the search field is its one stop, the results are reached by arrow', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const input = wrapper.get('[data-test="task-picker-input"]').element
    const results = wrapper.findAll('[data-test="task-picker-result"]')
    expect(results.map((r) => r.attributes('tabindex'))).toEqual(['-1', '-1', '-1'])
    pressTab(input)
    expect(document.activeElement).toBe(input)
    pressTab(input, { shift: true })
    expect(document.activeElement).toBe(input)
  })

  it('tells a screen reader which result is highlighted, and keeps the cursor typing', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const input = wrapper.get('[data-test="task-picker-input"]')
    const results = wrapper.findAll('[data-test="task-picker-result"]')
    const list = wrapper.get('[data-test="task-picker-results"]')
    expect(list.attributes('role')).toBe('listbox')
    expect(list.attributes('aria-label')).toBeTruthy() // a listbox needs a name
    expect(results.map((r) => r.attributes('role'))).toEqual(['option', 'option', 'option'])
    expect(input.attributes('aria-activedescendant')).toBe(results[0].attributes('id'))

    await input.trigger('keydown', { key: 'ArrowDown' })
    expect(input.attributes('aria-activedescendant')).toBe(results[1].attributes('id'))
    expect(results[1].attributes('data-highlighted')).toBe('')
    expect(document.activeElement).toBe(input.element)
  })

  it('highlights what the pointer is over, so Enter then picks that', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const input = wrapper.get('[data-test="task-picker-input"]')
    await wrapper.findAll('[data-test="task-picker-result"]')[2].trigger('pointermove')
    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('select')?.[0]).toEqual(['t3'])
  })

  it('keeps the highlight when the pointer leaves the list, so Enter still picks', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const input = wrapper.get('[data-test="task-picker-input"]')
    await wrapper.findAll('[data-test="task-picker-result"]')[1].trigger('pointermove')
    await wrapper.get('.palette').trigger('pointerleave')
    await flushPromises()
    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('select')?.[0]).toEqual(['t2'])
  })

  it('leaves Home and End to the search field, not the highlight', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const input = wrapper.get('[data-test="task-picker-input"]')
    await input.trigger('keydown', { key: 'ArrowDown' })
    for (const key of ['End', 'Home']) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      input.element.dispatchEvent(event)
      // the browser moves the cursor: nothing may prevent it
      expect(event.defaultPrevented).toBe(false)
    }
    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.emitted('select')?.[0]).toEqual(['t2'])
  })

  it('works from the keyboard alone: type part of a title, Enter picks the match', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const input = wrapper.get('[data-test="task-picker-input"]')

    await input.setValue('DEP')
    await flushPromises()
    expect(titles(wrapper)).toEqual(['DeployAcme · Website'])
    await input.trigger('keydown', { key: 'Enter' })

    expect(wrapper.emitted('select')).toEqual([['t2']])
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('gives the focus back to what opened it', async () => {
    const opener = document.createElement('button')
    const wrapper = await openFrom(opener)
    pressEscape(wrapper.get('[data-test="task-picker-input"]').element)
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
    expect(document.activeElement).toBe(opener)
  })
})
