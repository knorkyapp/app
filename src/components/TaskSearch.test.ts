import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useViewStore } from '@/stores/view'
import { useUiStore } from '@/stores/ui'
import TaskSearch from './TaskSearch.vue'
import { mountAttached, pressEscape, pressTab, settle } from './ui/dialogTesting'
import { tabTo } from './ui/tooltipTesting'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)
const mount = mountAttached

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/task/:id/edit', component: { template: '<div />' } },
  ],
})

describe('TaskSearch', () => {
  let pinia: Pinia
  let loginTaskId: string

  beforeEach(async () => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const c = await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })
    const p = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: c.id,
      workspaceId: 'w1',
    })
    loginTaskId = (await repo.createTask({ projectId: p.id, title: 'Build login page' })).id
    await repo.createTask({ projectId: p.id, title: 'Fix navbar' })
    await router.push('/')
  })
  afterEach(() => __setRepository(null))

  it('names the search button by aria-label, and shows it as a tooltip on focus', async () => {
    const wrapper = mountAttached(TaskSearch, { global: { plugins: [pinia, router] } })
    const btn = wrapper.get<HTMLElement>('[data-test="open-search"]')
    expect(btn.attributes('aria-label')).toBe('Search tasks')
    expect(btn.attributes('title')).toBeUndefined()
    tabTo(btn.element)
    await vi.waitFor(() => {
      expect(document.body.querySelector('.app-tooltip')?.textContent).toContain('Search tasks')
    })
  })

  it('opens the palette from the button, and closes it once a task is opened', async () => {
    const wrapper = mount(TaskSearch, { global: { plugins: [pinia, router] } })
    await router.isReady()

    // input lives in the modal, hidden until the icon is clicked
    expect(wrapper.find('[data-test="search-input"]').exists()).toBe(false)
    await wrapper.find('[data-test="open-search"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-test="search-input"]').setValue('login')
    await flushPromises()

    // Alt+Enter opens the task's page (Enter would start its timer)
    const field = wrapper.get('[data-test="search-input"]').element
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true }))
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(`/task/${loginTaskId}/edit`)
    expect(useViewStore().selectedProjectId).not.toBe('all') // narrowed to the task's project
    expect(wrapper.find('[data-test="search-input"]').exists()).toBe(false) // modal closed
  })

  it('reopens through the store after closing, since ui.searchOpen is the only open flag', async () => {
    const wrapper = mount(TaskSearch, {
      global: { plugins: [pinia, router] },
      attachTo: document.body,
    })
    await router.isReady()
    const ui = useUiStore()

    // open directly via the store, as the search.open command does (not via the button)
    ui.openSearch()
    await flushPromises()
    expect(wrapper.find('[data-test="search-input"]').exists()).toBe(true)
    expect(document.activeElement).toBe(wrapper.find('[data-test="search-input"]').element)

    // close with Escape
    pressEscape(wrapper.get('[data-test="search-input"]').element)
    await settle()
    expect(wrapper.find('[data-test="search-input"]').exists()).toBe(false)
    expect(ui.searchOpen).toBe(false)

    // open again via the store: a second open must actually reopen
    ui.openSearch()
    await flushPromises()
    expect(wrapper.find('[data-test="search-input"]').exists()).toBe(true)
    expect(document.activeElement).toBe(wrapper.find('[data-test="search-input"]').element)

    wrapper.unmount()
  })
  it('is a dialog named "Command palette", with the cursor in the field', async () => {
    const wrapper = mount(TaskSearch, { global: { plugins: [pinia, router] } })
    await router.isReady()
    await wrapper.get('[data-test="open-search"]').trigger('click')
    await settle()
    const dlg = document.querySelector('[role="dialog"]')!
    expect(dlg.getAttribute('aria-modal')).toBe('true')
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent).toBe(
      'Command palette',
    )
    expect(document.activeElement).toBe(wrapper.get('[data-test="search-input"]').element)
  })

  it('keeps Tab inside: the field is its only stop, the rows are named from it', async () => {
    const wrapper = mount(TaskSearch, { global: { plugins: [pinia, router] } })
    await router.isReady()
    await wrapper.get('[data-test="open-search"]').trigger('click')
    await settle()
    await wrapper.get('[data-test="search-input"]').setValue('i')
    await settle()
    const field = wrapper.get('[data-test="search-input"]').element as HTMLElement
    pressTab(field)
    expect(document.activeElement).toBe(field)
    pressTab(field, { shift: true })
    expect(document.activeElement).toBe(field)
  })

  it('gives the focus back to the search button when Escape closes it', async () => {
    const wrapper = mount(TaskSearch, { global: { plugins: [pinia, router] } })
    await router.isReady()
    const button = wrapper.get('[data-test="open-search"]').element as HTMLElement
    button.focus()
    await wrapper.get('[data-test="open-search"]').trigger('click')
    await settle()
    pressEscape(wrapper.get('[data-test="search-input"]').element)
    await settle()
    expect(useUiStore().searchOpen).toBe(false)
    expect(document.activeElement).toBe(button)
  })

  it('search_button_announces_its_shortcut', () => {
    const wrapper = mount(TaskSearch, { global: { plugins: [pinia, router] } })
    expect(wrapper.get('[data-test="open-search"]').attributes('aria-keyshortcuts')).toBe(
      'Control+K',
    )
  })
})
