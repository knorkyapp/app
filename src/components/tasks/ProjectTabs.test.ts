import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '@/i18n'
import { useViewStore } from '@/stores/view'
import { useTasksStore } from '@/stores/tasks'
import type { Task } from '@/domain/types'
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

function mountTabs(projects = [project('p1', 'Website'), project('p2', 'Garden')]) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const wrapper = mount(ProjectTabs, {
    props: { projects, query: '' },
    global: { plugins: [pinia, i18n] },
  })
  return { wrapper, view: useViewStore(), tasks: useTasksStore() }
}

/** The client's place for tasks without a project. */
const noProject = () => project('c1:no-project', 'No project')
const taskIn = (projectId: string) => ({ id: `t-${projectId}`, projectId }) as unknown as Task

const pills = (w: ReturnType<typeof mountTabs>['wrapper']) => w.findAll('.tab').map((b) => b.text())

describe('ProjectTabs: the switch', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('switches between tasks and notes with two named icons', async () => {
    const { wrapper, view } = mountTabs()
    view.selectClient('c1')
    await wrapper.vm.$nextTick()
    const notes = wrapper.get('[data-test="tab-notes"]')
    const tasks = wrapper.get('[data-test="tab-tasks"]')
    // icons only, each with its name for a screen reader and a tooltip
    expect(notes.text()).toBe('')
    expect(notes.attributes('aria-label')).toBe('Notes')
    expect(tasks.attributes('aria-label')).toBe('Tasks')
    expect(tasks.attributes('aria-pressed')).toBe('true')
    // tasks first, then notes
    expect(wrapper.findAll('[role="group"] button').map((b) => b.attributes('data-test'))).toEqual([
      'tab-tasks',
      'tab-notes',
    ])
    expect(wrapper.find('[data-test="task-sort-open"]').exists()).toBe(true)

    await notes.trigger('click')
    expect(view.pageTab).toBe('notes')
    expect(notes.attributes('aria-pressed')).toBe('true')
    expect(tasks.attributes('aria-pressed')).toBe('false')
    // the task filter and sort have nothing to act on there
    expect(wrapper.find('[data-test="task-sort-open"]').exists()).toBe(false)
    await tasks.trigger('click')
    expect(view.pageTab).toBe('tasks')
  })

  it('has no "All" pill: the tasks half took its place', async () => {
    const { wrapper, view } = mountTabs()
    view.selectClient('c1')
    await wrapper.vm.$nextTick()
    expect(pills(wrapper)).toEqual(['Website', 'Garden'])
  })

  it('keeps the picked project when switching sides', async () => {
    const { wrapper, view } = mountTabs()
    view.selectClient('c1')
    await wrapper.vm.$nextTick()
    await wrapper.get('[data-test="project-pill-p2"]').trigger('click')
    await wrapper.get('[data-test="tab-notes"]').trigger('click')
    expect(view.selectedProjectId).toBe('p2')
    // a pill picked on the notes side stays on the notes side
    await wrapper.get('[data-test="project-pill-p1"]').trigger('click')
    expect(view.pageTab).toBe('notes')
    expect(view.selectedProjectId).toBe('p1')
  })

  it('gives a project without a client only the switch', async () => {
    const { wrapper, view } = mountTabs([project('p1', 'Website')])
    view.selectLooseProject('p1')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-test="tab-notes"]').exists()).toBe(true)
    expect(pills(wrapper)).toEqual([])
  })

  it('has no switch while nothing is open', () => {
    const { wrapper } = mountTabs()
    expect(wrapper.find('[data-test="tab-notes"]').exists()).toBe(false)
  })

  it('keeps notes open when the sidebar moves to another client', async () => {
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
    try {
      const { wrapper, view } = mountTabs()
      view.selectClient('c1')
      await wrapper.vm.$nextTick()
      expect(wrapper.get('[data-test="tab-notes"]').attributes('aria-label')).toBe('Notizen')
      expect(wrapper.get('[data-test="tab-tasks"]').attributes('aria-label')).toBe('Aufgaben')
      expect(wrapper.get('[role="group"]').attributes('aria-label')).toBe(
        'Aufgaben oder Notizen zeigen',
      )
    } finally {
      i18n.global.locale.value = 'en'
    }
  })
})

describe('ProjectTabs: project pills filter', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('a pill is a pressed button; picked again it lets go', async () => {
    const { wrapper, view } = mountTabs()
    view.selectClient('c1')
    await wrapper.vm.$nextTick()
    const pill = wrapper.get('[data-test="project-pill-p1"]')
    expect(pill.element.tagName).toBe('BUTTON')
    expect(pill.attributes('aria-pressed')).toBe('false')
    await pill.trigger('click')
    expect(view.selectedProjectId).toBe('p1')
    expect(pill.attributes('aria-pressed')).toBe('true')
    await pill.trigger('click')
    expect(view.selectedProjectId).toBe('all')
    expect(pill.attributes('aria-pressed')).toBe('false')
  })

  it('has no pencil: a project is edited from the header', async () => {
    const { wrapper, view } = mountTabs()
    view.selectClient('c1')
    view.toggleProject('p1')
    await wrapper.vm.$nextTick()
    expect(wrapper.find('[data-test="edit-project-p1"]').exists()).toBe(false)
  })

  it('shows no pills for one project and no tasks without a project', async () => {
    const { wrapper, view } = mountTabs([noProject(), project('p1', 'Website')])
    view.selectClient('c1')
    await wrapper.vm.$nextTick()
    expect(pills(wrapper)).toEqual([])
  })

  it('shows the pills for one project beside tasks without a project', async () => {
    const { wrapper, view, tasks } = mountTabs([noProject(), project('p1', 'Website')])
    tasks.lookup = new Map([['t1', taskIn('c1:no-project')]])
    view.selectClient('c1')
    await wrapper.vm.$nextTick()
    expect(pills(wrapper)).toEqual(['No project', 'Website'])
  })

  it('lets go of a picked project whose pill is no longer shown', async () => {
    const { wrapper, view, tasks } = mountTabs([noProject(), project('p1', 'Website')])
    tasks.lookup = new Map([['t1', taskIn('c1:no-project')]])
    tasks.allLoaded = true
    view.selectClient('c1')
    view.toggleProject('p1')
    await wrapper.vm.$nextTick()
    expect(view.selectedProjectId).toBe('p1')
    tasks.lookup = new Map()
    await wrapper.vm.$nextTick()
    expect(view.selectedProjectId).toBe('all')
  })

  it('scrolls a picked pill into view', async () => {
    const scrolled: Element[] = []
    const spy = vi.spyOn(HTMLElement.prototype, 'scrollIntoView').mockImplementation(function (
      this: Element,
    ) {
      scrolled.push(this)
    })
    try {
      const { wrapper, view } = mountTabs()
      view.selectClient('c1')
      view.toggleProject('p2')
      await wrapper.vm.$nextTick()
      await wrapper.vm.$nextTick()
      expect(scrolled.at(-1)).toBe(wrapper.get('[data-test="project-pill-p2"]').element)
    } finally {
      spy.mockRestore()
    }
  })
})
