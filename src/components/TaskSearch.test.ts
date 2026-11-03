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

  it('opens the palette, finds a task by name, and opens its detail page on click', async () => {
    const wrapper = mount(TaskSearch, { global: { plugins: [pinia, router] } })
    await router.isReady()

    // input lives in the modal, hidden until the icon is clicked
    expect(wrapper.find('[data-test="search-input"]').exists()).toBe(false)
    await wrapper.find('[data-test="open-search"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-test="search-input"]').setValue('login')
    await flushPromises()

    const results = wrapper.findAll('[data-test="search-result"]')
    expect(results).toHaveLength(1)
    expect(results[0].text()).toContain('Build login page')
    expect(results[0].text()).toContain('Acme') // shows context

    await results[0].trigger('click')
    await flushPromises()
    // the task has a dedicated page — go straight there, not back to the list
    expect(router.currentRoute.value.path).toBe(`/task/${loginTaskId}/edit`)
    const view = useViewStore()
    expect(view.selectedClientId).toBeTruthy()
    expect(view.selectedProjectId).not.toBe('all') // narrowed to the task's project
    expect(wrapper.find('[data-test="search-input"]').exists()).toBe(false) // modal closed
  })

  it('finds a task by the text in its task fields', async () => {
    const repo = await getRepository()
    const field = await repo.createTaskField({ workspaceId: 'w1', label: 'Ticket', type: 'text' })
    await repo.setTaskFieldValue(loginTaskId, field.id, 'ACME-4711')
    const wrapper = mount(TaskSearch, { global: { plugins: [pinia, router] } })
    await router.isReady()
    await wrapper.find('[data-test="open-search"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-test="search-input"]').setValue('acme-47')
    await flushPromises()

    const results = wrapper.findAll('[data-test="search-result"]')
    expect(results).toHaveLength(1)
    expect(results[0].text()).toContain('Build login page')
  })

  it('opens the top hit on Enter', async () => {
    const wrapper = mount(TaskSearch, { global: { plugins: [pinia, router] } })
    await router.isReady()
    await wrapper.find('[data-test="open-search"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-test="search-input"]').setValue('login')
    await flushPromises()

    await wrapper.find('[data-test="search-input"]').trigger('keyup.enter')
    await flushPromises()
    expect(router.currentRoute.value.path).toBe(`/task/${loginTaskId}/edit`)
  })

  it('shows the Linear identifier on a hit that came from an issue', async () => {
    const repo = await getRepository()
    const p = (await repo.listProjects())[0]
    await repo.createTaskFromIssue(
      { projectId: p.id, title: 'Fix login flow' },
      {
        source: 'linear',
        externalId: 'uuid-1',
        identifier: 'ENG-214',
        url: 'https://linear.app/acme/issue/ENG-214',
      },
    )

    const wrapper = mount(TaskSearch, { global: { plugins: [pinia, router] } })
    await router.isReady()
    await wrapper.find('[data-test="open-search"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-test="search-input"]').setValue('login')
    await flushPromises()

    const rows = wrapper.findAll('[data-test="search-result"]')
    const linked = rows.find((r) => r.text().includes('Fix login flow'))!
    expect(linked.find('[data-test="task-link-badge"]').text()).toContain('ENG-214')
    expect(linked.find('[data-test="linear-logo"]').exists()).toBe(true)
    // the row itself navigates, so the badge must not be a nested anchor
    expect(linked.find('[data-test="task-link-badge"]').element.tagName).toBe('SPAN')

    // an unlinked task keeps a clean row
    const plain = rows.find((r) => r.text().includes('Build login page'))!
    expect(plain.find('[data-test="task-link-badge"]').exists()).toBe(false)
  })

  it('finds a task by the identifier of the issue it came from', async () => {
    const repo = await getRepository()
    const p = (await repo.listProjects())[0]
    await repo.createTaskFromIssue(
      { projectId: p.id, title: 'Fix login flow' },
      {
        source: 'linear',
        externalId: 'uuid-1',
        identifier: 'ENG-214',
        url: 'https://linear.app/acme/issue/ENG-214',
      },
    )
    await repo.createTaskFromIssue(
      { projectId: p.id, title: 'Rotate keys' },
      {
        source: 'github',
        externalId: 'gh-7',
        identifier: 'app#42',
        url: 'https://github.com/acme/app/issues/42',
      },
    )

    const wrapper = mount(TaskSearch, { global: { plugins: [pinia, router] } })
    await router.isReady()
    await wrapper.find('[data-test="open-search"]').trigger('click')
    await flushPromises()

    // the identifier as one would type it, case and all, or just its number
    for (const q of ['eng-214', '214']) {
      await wrapper.find('[data-test="search-input"]').setValue(q)
      await flushPromises()
      const rows = wrapper.findAll('[data-test="search-result"]')
      expect(rows.map((r) => r.text())).toEqual([expect.stringContaining('Fix login flow')])
    }
    await wrapper.find('[data-test="search-input"]').setValue('#42')
    await flushPromises()
    expect(wrapper.findAll('[data-test="search-result"]').map((r) => r.text())).toEqual([
      expect.stringContaining('Rotate keys'),
    ])
  })

  it('shows an empty state when nothing matches', async () => {
    const wrapper = mount(TaskSearch, { global: { plugins: [pinia, router] } })
    await router.isReady()
    await wrapper.find('[data-test="open-search"]').trigger('click')
    await flushPromises()
    await wrapper.find('[data-test="search-input"]').setValue('zzzzz')
    await flushPromises()
    expect(wrapper.find('[data-test="search-empty"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-test="search-result"]')).toHaveLength(0)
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
  it('is a dialog named "Search tasks", with the cursor in the field', async () => {
    const wrapper = mount(TaskSearch, { global: { plugins: [pinia, router] } })
    await router.isReady()
    await wrapper.get('[data-test="open-search"]').trigger('click')
    await settle()
    const dlg = document.querySelector('[role="dialog"]')!
    expect(dlg.getAttribute('aria-modal')).toBe('true')
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent).toBe(
      'Search tasks',
    )
    expect(document.activeElement).toBe(wrapper.get('[data-test="search-input"]').element)
  })

  it('keeps Tab inside: from the last result it comes round to the field', async () => {
    const wrapper = mount(TaskSearch, { global: { plugins: [pinia, router] } })
    await router.isReady()
    await wrapper.get('[data-test="open-search"]').trigger('click')
    await settle()
    await wrapper.get('[data-test="search-input"]').setValue('i') // "Build login page", "Fix navbar"
    await settle()
    const rows = wrapper.findAll('[data-test="search-result"]')
    expect(rows.length).toBeGreaterThan(1)
    const last = rows[rows.length - 1].element as HTMLElement
    last.focus()
    pressTab(last)
    expect(document.activeElement).toBe(wrapper.get('[data-test="search-input"]').element)
    pressTab(document.activeElement!, { shift: true })
    expect(document.activeElement).toBe(last)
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
})
