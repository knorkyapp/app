import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '@/i18n'
import { useViewStore } from '@/stores/view'
import type { Project } from '@/domain/types'
import ProjectTabs from './ProjectTabs.vue'

const STAMP = '2026-01-01T00:00:00.000Z'
function project(id: string, name: string): Project {
  return {
    id,
    workspaceId: 'w1',
    clientId: 'c1',
    name,
    color: '#00ff00',
    hourlyRateCents: null,
    archived: false,
    defaultTaskType: 'work',
    deletedAt: null,
    createdAt: STAMP,
    updatedAt: STAMP,
  }
}

function mountTabs() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(ProjectTabs, {
    props: { projects: [project('p1', 'Website'), project('p2', 'Garden')], query: '' },
    global: { plugins: [pinia, i18n] },
  })
  return { wrapper, view: useViewStore() }
}

describe('ProjectTabs', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('project_pill_is_a_pressed_button_and_space_selects_it', async () => {
    const { wrapper, view } = mountTabs()
    const pills = wrapper.findAll('.tab')
    expect(pills.map((p) => p.element.tagName)).toEqual(['BUTTON', 'BUTTON', 'BUTTON'])
    expect(pills.every((p) => p.attributes('type') === 'button')).toBe(true)
    expect(pills[0].attributes('aria-pressed')).toBe('true') // All
    expect(pills[1].attributes('aria-pressed')).toBe('false')

    // a real button turns Space/Enter into a click; the click is what selects
    await pills[1].trigger('click')
    expect(view.selectedProjectId).toBe('p1')
    expect(wrapper.findAll('.tab')[1].attributes('aria-pressed')).toBe('true')
    expect(wrapper.findAll('.tab')[0].attributes('aria-pressed')).toBe('false')
  })

  it('a_selected_project_scrolls_itself_and_its_pencil_into_view', async () => {
    const scrolled: Element[] = []
    const spy = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (
      this: Element,
    ) {
      scrolled.push(this)
    })
    try {
      const { wrapper, view } = mountTabs()
      view.selectProject('p2')
      await wrapper.vm.$nextTick()
      await wrapper.vm.$nextTick()
      expect(scrolled).toHaveLength(1)
      expect(scrolled[0].contains(wrapper.find('[data-test="edit-project-p2"]').element)).toBe(true)
    } finally {
      spy.mockRestore()
    }
  })

  it('the_edit_pencil_is_not_inside_the_pill', async () => {
    const { wrapper, view } = mountTabs()
    view.selectProject('p1')
    await wrapper.vm.$nextTick()
    const pencil = wrapper.find('[data-test="edit-project-p1"]')
    expect(pencil.exists()).toBe(true)
    expect(pencil.element.closest('.tab')).toBeNull()
    expect(pencil.attributes('aria-label')).toBe('Edit project Website')
    // right after the active pill
    expect(wrapper.findAll('.tab')[1].element.nextElementSibling).toBe(pencil.element)

    await pencil.trigger('click')
    expect(wrapper.emitted('edit-project')?.[0]).toEqual([project('p1', 'Website')])
    expect(view.selectedProjectId).toBe('p1')
  })
})

describe('ProjectTabs: tasks or notes', () => {
  beforeEach(() => setActivePinia(createPinia()))

  const pressed = (w: ReturnType<typeof mountTabs>['wrapper']) =>
    w
      .findAll('button[aria-pressed="true"]')
      .map((b) => b.text())
      .join('|')

  it('offers Notes beside a client’s projects, and it replaces their tasks', async () => {
    const { wrapper, view } = mountTabs()
    view.selectClient('c1')
    await wrapper.vm.$nextTick()
    const notes = wrapper.get('[data-test="tab-notes"]')
    expect(notes.text()).toBe('Notes')
    expect(wrapper.find('[data-test="task-sort-open"]').exists()).toBe(true)
    await notes.trigger('click')
    expect(view.pageTab).toBe('notes')
    expect(pressed(wrapper)).toBe('Notes')
    // the task filter and sort have nothing to act on there
    expect(wrapper.find('[data-test="task-sort-open"]').exists()).toBe(false)
    // a project pill brings its tasks back
    await wrapper
      .findAll('button')
      .find((b) => b.text() === 'Garden')!
      .trigger('click')
    expect(view.pageTab).toBe('tasks')
    expect(pressed(wrapper)).toBe('Garden')
  })

  it('scrolls a selected Notes pill into view, as a project pill does', async () => {
    const scrolled: Element[] = []
    const spy = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (
      this: Element,
    ) {
      scrolled.push(this)
    })
    try {
      const { wrapper, view } = mountTabs()
      view.selectClient('c1')
      await wrapper.vm.$nextTick()
      await wrapper.get('[data-test="tab-notes"]').trigger('click')
      await wrapper.vm.$nextTick()
      await wrapper.vm.$nextTick()
      expect(scrolled.at(-1)).toBe(wrapper.get('[data-test="tab-notes"]').element)
    } finally {
      spy.mockRestore()
    }
  })

  it('gives a project without a client only Tasks and Notes', async () => {
    const { wrapper, view } = mountTabs()
    view.selectLooseProject('p1')
    await wrapper.vm.$nextTick()
    const labels = wrapper.findAll('button.tab').map((b) => b.text())
    expect(labels).toEqual(['Tasks', 'Notes'])
    expect(pressed(wrapper)).toBe('Tasks')
    await wrapper.get('[data-test="tab-notes"]').trigger('click')
    expect(pressed(wrapper)).toBe('Notes')
    await wrapper.get('[data-test="tab-tasks"]').trigger('click')
    expect(view.pageTab).toBe('tasks')
  })

  it('has no Notes while nothing is open', () => {
    const { wrapper } = mountTabs()
    expect(wrapper.find('[data-test="tab-notes"]').exists()).toBe(false)
  })

  it('keeps Notes open when the sidebar moves to another client', async () => {
    const { view } = mountTabs()
    view.selectClient('c1')
    view.showTab('notes')
    view.selectClient('c2')
    expect(view.pageTab).toBe('notes')
    // a task to be shown brings the tasks back
    view.highlightTask('t1')
    expect(view.pageTab).toBe('tasks')
  })

  it('is in German', async () => {
    i18n.global.locale.value = 'de'
    const { wrapper, view } = mountTabs()
    view.selectLooseProject('p1')
    await wrapper.vm.$nextTick()
    expect(wrapper.findAll('button.tab').map((b) => b.text())).toEqual(['Aufgaben', 'Notizen'])
    i18n.global.locale.value = 'en'
  })
})
