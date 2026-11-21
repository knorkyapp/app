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
    const spy = vi
      .spyOn(HTMLElement.prototype, 'scrollIntoView' as never)
      .mockImplementation(function (this: Element) {
        scrolled.push(this)
      } as never)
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
