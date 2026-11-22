import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount as baseMount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useSettingsStore } from '@/stores/settings'
import { localDay } from '@/utils/dueDate'
import Tasks from './index.vue'
import { withTestRouter } from '@/components/ui/routerTesting'
import { openWithKeyboard, page } from '@/components/ui/menuTesting'

// The task list's sort and grouping choice (settings.taskSort, taskGrouping).
const mount = withTestRouter(baseMount)

describe('Tasks page: sort and group', () => {
  enableAutoUnmount(afterEach)
  let pinia: Pinia

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const client = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
    const p = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: client.id,
      workspaceId: 'w1',
    })
    // new tasks land on top: the own order is Zebra, Apple, Mango
    await repo.createTask({ projectId: p.id, title: 'Mango' })
    await repo.createTask({ projectId: p.id, title: 'Apple', dueDate: localDay() })
    await repo.createTask({ projectId: p.id, title: 'Zebra' })
  })

  async function render() {
    const wrapper = mount(Tasks, { attachTo: document.body, global: { plugins: [pinia] } })
    await flushPromises()
    return wrapper
  }
  const titles = (w: Awaited<ReturnType<typeof render>>) =>
    w.findAll('[data-test="task-title"]').map((t) => t.text())
  const heads = (w: Awaited<ReturnType<typeof render>>) =>
    w.findAll('[data-test="open-date-sep"]').map((t) => t.text())

  it('shows the own order by default: draggable, no hint', async () => {
    const wrapper = await render()
    expect(titles(wrapper)).toEqual(['Zebra', 'Apple', 'Mango'])
    expect(wrapper.find('[data-test="task-card"]').attributes('draggable')).toBe('true')
    expect(wrapper.find('[data-test="task-sorted-hint"]').exists()).toBe(false)
  })

  it('sorts by title, turns dragging off, and says how to get it back', async () => {
    useSettingsStore().taskSort = 'title'
    const wrapper = await render()
    expect(titles(wrapper)).toEqual(['Apple', 'Mango', 'Zebra'])
    expect(wrapper.find('[data-test="task-card"]').attributes('draggable')).toBe('false')
    expect(wrapper.find('[data-test="task-sorted-hint"]').text()).toContain('Title A–Z')

    await wrapper.find('[data-test="task-sort-own"]').trigger('click')
    await flushPromises()
    expect(useSettingsStore().taskSort).toBe('own')
    expect(titles(wrapper)).toEqual(['Zebra', 'Apple', 'Mango'])
    expect(wrapper.find('[data-test="task-sorted-hint"]').exists()).toBe(false)
  })

  it('sorts by due date: dated tasks first, the rest in own order', async () => {
    useSettingsStore().taskSort = 'due'
    const wrapper = await render()
    expect(titles(wrapper)).toEqual(['Apple', 'Zebra', 'Mango'])
  })

  it('groups by due date under its headings', async () => {
    useSettingsStore().taskGrouping = 'due'
    const wrapper = await render()
    expect(heads(wrapper)).toEqual(['Today', 'No date'])
    expect(titles(wrapper)).toEqual(['Apple', 'Zebra', 'Mango'])
  })

  it('shows one plain list without headings when grouping is none', async () => {
    useSettingsStore().taskGrouping = 'due'
    const wrapper = await render()
    expect(heads(wrapper)).toHaveLength(2)

    useSettingsStore().taskGrouping = 'none'
    await flushPromises()
    expect(heads(wrapper)).toEqual([])
    expect(titles(wrapper)).toEqual(['Zebra', 'Apple', 'Mango'])
  })

  it('sets both from the menu at the end of the project pills', async () => {
    const wrapper = await render()
    const trigger = wrapper.find('[data-test="task-sort-open"]')
    expect(trigger.attributes('aria-label')).toBe('Sort and group tasks')
    expect(trigger.classes()).not.toContain('changed')

    await openWithKeyboard(trigger.element)
    await page().find('[data-test="task-sort-title"]').trigger('click')
    await flushPromises()
    expect(useSettingsStore().taskSort).toBe('title')
    expect(titles(wrapper)).toEqual(['Apple', 'Mango', 'Zebra'])
    expect(wrapper.find('[data-test="task-sort-open"]').classes()).toContain('changed')
  })
})
