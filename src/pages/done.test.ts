import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useViewStore } from '@/stores/view'
import { useBreadcrumbsStore } from '@/stores/breadcrumbs'
import Done from './done.vue'

const Blank = { template: '<div />' }

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Blank },
      { path: '/done', component: Done },
      { path: '/task/:id/edit', component: Blank },
    ],
  })
}

let workspaceId = ''
let clientId = ''
let projectId = ''
let otherProjectId = ''

/**
 * Seed `count` done tasks in `project`, each worked one day apart, starting
 * `dayOffset` days after 2026-07-01. Pass distinct offsets across calls when a
 * test cares about relative order. Otherwise tasks seeded on the same day
 * fall through `sortDoneTasks`'s id tiebreak, and memoryAdapter ids come from
 * `crypto.randomUUID()`, so the order would be random from run to run.
 */
async function seedDone(project: string, count: number, prefix: string, dayOffset = 0) {
  const repo = await getRepository()
  for (let i = 0; i < count; i++) {
    const t = await repo.createTask({ projectId: project, title: `${prefix}-${i}` })
    const start = new Date(2026, 6, 1)
    start.setDate(start.getDate() + dayOffset + i)
    await repo.createEntry({
      taskId: t.id,
      startTime: start.toISOString(),
      endTime: new Date(start.getTime() + 60_000).toISOString(),
      note: '',
    })
    await repo.updateTask({ ...t, done: true }, t)
  }
}

async function mountDone(query = '') {
  const pinia = createPinia()
  setActivePinia(pinia)
  const view = useViewStore()
  view.selectedWorkspaceId = workspaceId
  const router = makeRouter()
  await router.push(`/done${query}`)
  await router.isReady()
  const wrapper = mount(Done, { global: { plugins: [pinia, router] } })
  await flushPromises()
  return { wrapper, router }
}

const rows = (w: Awaited<ReturnType<typeof mountDone>>['wrapper']) =>
  w.findAll('[data-test="done-row"]')

/** The trail this page publishes for the status bar to render. */
const trail = () => useBreadcrumbsStore().items

/** Only the crumbs that carry a destination; the last one never does. */
const crumbLinks = () => trail().filter((c, i, all) => c.to && i < all.length - 1)

/** Every crumb label, links and current alike, in order. */
const crumbLabels = () => trail().map((c) => c.label)

describe('Done page', () => {
  enableAutoUnmount(afterEach)

  beforeEach(async () => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    const ws = await repo.createWorkspace({ name: 'Main', color: '#ffffff', icon: '🏠' })
    workspaceId = ws.id
    const client = await repo.createClient({
      name: 'Acme',
      color: '#ff0000',
      workspaceId,
    })
    clientId = client.id
    const p = await repo.createProject({
      name: 'Website',
      color: '#00ff00',
      clientId: client.id,
      workspaceId,
    })
    const other = await repo.createProject({
      name: 'Other',
      color: '#0000ff',
      clientId: client.id,
      workspaceId,
    })
    projectId = p.id
    otherProjectId = other.id
  })

  it('shows the first 50 of 60 done tasks', async () => {
    await seedDone(projectId, 60, 'T')
    const { wrapper } = await mountDone(`?project=${projectId}`)
    expect(rows(wrapper)).toHaveLength(50)
    expect(wrapper.find('[data-test="done-position"]').text()).toContain('60')
  })

  it('advances to the last page with Next', async () => {
    await seedDone(projectId, 60, 'T')
    const { wrapper } = await mountDone(`?project=${projectId}`)
    await wrapper.find('[data-test="done-next"]').trigger('click')
    await flushPromises()
    expect(rows(wrapper)).toHaveLength(10)
  })

  it('each page is a history step: Back returns to the page before', async () => {
    await seedDone(projectId, 60, 'T')
    const { wrapper, router } = await mountDone(`?project=${projectId}`)
    await wrapper.find('[data-test="done-next"]').trigger('click')
    await flushPromises()
    router.back()
    await flushPromises()
    expect(router.currentRoute.value.query.page).toBeUndefined()
    expect(rows(wrapper)).toHaveLength(50)
  })

  it('disables Prev on the first page and Next on the last', async () => {
    await seedDone(projectId, 60, 'T')
    const { wrapper } = await mountDone(`?project=${projectId}`)
    expect(wrapper.find('[data-test="done-prev"]').attributes('disabled')).toBeDefined()
    expect(wrapper.find('[data-test="done-next"]').attributes('disabled')).toBeUndefined()

    await wrapper.find('[data-test="done-next"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="done-prev"]').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('[data-test="done-next"]').attributes('disabled')).toBeDefined()
  })

  it('orders the most recently done task first', async () => {
    await seedDone(projectId, 3, 'T')
    const { wrapper } = await mountDone(`?project=${projectId}`)
    expect(rows(wrapper)[0].text()).toContain('T-2') // seeded latest
  })

  it('filters to the project named in the query', async () => {
    await seedDone(projectId, 2, 'Site')
    await seedDone(otherProjectId, 2, 'Other')
    const { wrapper } = await mountDone(`?project=${projectId}`)
    expect(rows(wrapper)).toHaveLength(2)
    expect(wrapper.text()).not.toContain('Other-0')
  })

  it('shows every project in the workspace when the project filter is all', async () => {
    await seedDone(projectId, 2, 'Site')
    await seedDone(otherProjectId, 2, 'Other')
    const { wrapper } = await mountDone('?project=all&client=all')
    expect(rows(wrapper)).toHaveLength(4)
  })

  it('drops the page when a filter changes', async () => {
    await seedDone(projectId, 60, 'T')
    const { wrapper, router } = await mountDone(`?project=${projectId}&page=2`)
    expect(rows(wrapper)).toHaveLength(10)

    await wrapper.find('[data-test="done-project"]').setValue('all')
    await flushPromises()

    expect(router.currentRoute.value.query.page).toBeUndefined()
    expect(rows(wrapper)).toHaveLength(50)
  })

  it('scrolls back to the top when paging', async () => {
    await seedDone(projectId, 60, 'T')
    const { wrapper } = await mountDone(`?project=${projectId}`)
    // jsdom has no scrollIntoView, so the component's optional call is a no-op
    // until we supply one here
    const scrollIntoView = vi.fn()
    ;(wrapper.element as HTMLElement).scrollIntoView = scrollIntoView

    await wrapper.find('[data-test="done-next"]').trigger('click')
    await flushPromises()

    expect(scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: 'start' }))
  })

  it('also scrolls to the top when paging backwards', async () => {
    await seedDone(projectId, 60, 'T')
    const { wrapper } = await mountDone(`?project=${projectId}&page=2`)
    const scrollIntoView = vi.fn()
    ;(wrapper.element as HTMLElement).scrollIntoView = scrollIntoView

    await wrapper.find('[data-test="done-prev"]').trigger('click')
    await flushPromises()

    expect(scrollIntoView).toHaveBeenCalledTimes(1)
  })

  it('clamps a page past the end', async () => {
    await seedDone(projectId, 60, 'T')
    const { wrapper } = await mountDone(`?project=${projectId}&page=99`)
    expect(rows(wrapper)).toHaveLength(10) // last page
  })

  it('shows an empty state and no pager when nothing matches', async () => {
    const { wrapper } = await mountDone(`?project=${projectId}`)
    expect(rows(wrapper)).toHaveLength(0)
    expect(wrapper.find('[data-test="done-empty"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="done-pager"]').exists()).toBe(false)
  })

  it('offers a filter reset in the empty state, but only while filtered', async () => {
    const filteredView = await mountDone(`?project=${projectId}`)
    expect(filteredView.wrapper.find('[data-test="done-clear"]').exists()).toBe(true)

    // nothing is narrowing the view here, so there is nothing to reset
    const unfiltered = await mountDone('?client=all&project=all')
    expect(unfiltered.wrapper.find('[data-test="done-clear"]').exists()).toBe(false)
  })

  it('clearing filters from the empty state reveals the hidden tasks', async () => {
    // seeded under "Website", but the view is filtered to the empty "Other"
    await seedDone(projectId, 2, 'Hidden')
    const { wrapper, router } = await mountDone(`?project=${otherProjectId}`)
    expect(rows(wrapper)).toHaveLength(0)

    await wrapper.find('[data-test="done-clear"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.query).toEqual({ client: 'all', project: 'all' })
    expect(rows(wrapper)).toHaveLength(2)
  })

  it('opens the task page when a row is clicked', async () => {
    await seedDone(projectId, 1, 'T')
    const { wrapper, router } = await mountDone(`?project=${projectId}`)
    await rows(wrapper)[0].find('button').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toMatch(/^\/task\/.+\/edit$/)
  })

  it('never lists done tasks from another workspace', async () => {
    const repo = await getRepository()
    const foreignClient = await repo.createClient({
      name: 'W2 Co',
      color: '#123123',
      workspaceId: 'w2',
    })
    const foreignProject = await repo.createProject({
      name: 'W2 Site',
      color: '#321321',
      clientId: foreignClient.id,
      workspaceId: 'w2',
    })
    await seedDone(projectId, 1, 'Mine')
    await seedDone(foreignProject.id, 1, 'Theirs')

    const { wrapper } = await mountDone('?client=all&project=all')
    expect(rows(wrapper)).toHaveLength(1)
    expect(wrapper.text()).toContain('Mine-0')
    expect(wrapper.text()).not.toContain('Theirs-0')
  })

  it('keeps the derived client pinned when switching to "All projects"', async () => {
    const repo = await getRepository()
    const beta = await repo.createClient({ name: 'Beta', color: '#abcdef', workspaceId })
    await seedDone(projectId, 1, 'Site') // a done task under Acme's "Website"

    const pinia = createPinia()
    setActivePinia(pinia)
    const view = useViewStore()
    view.selectedWorkspaceId = workspaceId
    view.selectedClientId = beta.id // sidebar points at a DIFFERENT client
    const router = makeRouter()
    await router.push(`/done?project=${projectId}`) // derives client = Acme
    await router.isReady()
    const wrapper = mount(Done, { global: { plugins: [pinia, router] } })
    await flushPromises()

    // without pinning, dropping the project would fall back to the sidebar's Beta
    await wrapper.find('[data-test="done-project"]').setValue('all')
    await flushPromises()

    expect(router.currentRoute.value.query.client).toBe(clientId) // Acme, not Beta
    expect(rows(wrapper)).toHaveLength(1)
    expect(wrapper.text()).toContain('Site-0')
  })

  it("offers only this workspace's clients in the client filter", async () => {
    const repo = await getRepository()
    await repo.createClient({ name: 'W2 Co', color: '#123123', workspaceId: 'w2' })

    const { wrapper } = await mountDone(`?project=${projectId}`)
    const labels = wrapper
      .find('[data-test="done-client"]')
      .findAll('option')
      .map((o) => o.text())
    expect(labels).toContain('Acme')
    expect(labels).not.toContain('W2 Co')
  })

  it('shows a workspace › Done tasks trail whatever the scope', async () => {
    // the selects carry scope, so the trail is a fixed location path
    for (const query of [
      `?project=${projectId}`,
      `?client=${clientId}&project=all`,
      '?client=all&project=all',
    ]) {
      await mountDone(query)
      expect(crumbLabels(), query).toEqual(['Main', 'Done tasks'])
    }
  })

  it('links the workspace crumb back to the task list', async () => {
    await mountDone(`?project=${projectId}&page=2`)
    expect(crumbLinks()).toHaveLength(1) // only the workspace crumb links
    expect(crumbLinks()[0].to).toBe('/')
  })

  it('falls back to the page title alone when no workspace is selected', async () => {
    const pinia = createPinia()
    setActivePinia(pinia)
    useViewStore().selectedWorkspaceId = null
    const router = makeRouter()
    await router.push('/done?client=all&project=all')
    await router.isReady()
    mount(Done, { global: { plugins: [pinia, router] } })
    await flushPromises()

    expect(crumbLabels()).toEqual(['Done tasks'])
  })

  it('renders both filter selects', async () => {
    const { wrapper } = await mountDone(`?project=${projectId}`)
    expect(wrapper.find('[data-test="done-client"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="done-project"]').exists()).toBe(true)
  })

  it('still shows done tasks from an archived project', async () => {
    await seedDone(projectId, 1, 'Archived')
    const repo = await getRepository()
    await repo.archiveProject(projectId)

    const all = await mountDone('?project=all&client=all')
    expect(rows(all.wrapper)).toHaveLength(1)

    const filtered = await mountDone(`?project=${projectId}`)
    expect(rows(filtered.wrapper)).toHaveLength(1)
  })

  it('renders a table with a header row', async () => {
    await seedDone(projectId, 1, 'T')
    const { wrapper } = await mountDone(`?project=${projectId}`)
    expect(wrapper.find('table.done-table').exists()).toBe(true)
    const headers = wrapper.findAll('thead th').map((h) => h.text())
    expect(headers).toEqual(['Task', 'Worked', 'Done'])
  })

  it('adds a Project column when the scope spans more than one project', async () => {
    await seedDone(projectId, 1, 'Site') // done 2026-07-01
    await seedDone(otherProjectId, 1, 'Other', 1) // done 2026-07-02, sorts first
    const { wrapper } = await mountDone('?client=all&project=all')
    const headers = wrapper.findAll('thead th').map((h) => h.text())
    expect(headers).toEqual(['Task', 'Project', 'Worked', 'Done'])
    expect(wrapper.findAll('[data-test="done-project-cell"]').map((c) => c.text())).toEqual([
      'Other',
      'Website',
    ])
  })

  it('gives every row the same cell count as the header', async () => {
    await seedDone(projectId, 1, 'Site')
    await seedDone(otherProjectId, 1, 'Other')
    const { wrapper } = await mountDone('?client=all&project=all')
    const headerCount = wrapper.findAll('thead th').length
    for (const row of rows(wrapper)) {
      expect(row.findAll('td')).toHaveLength(headerCount)
    }
  })

  it('opens the task page when the title button is clicked, navigating once', async () => {
    await seedDone(projectId, 1, 'T')
    const { wrapper, router } = await mountDone(`?project=${projectId}`)
    const push = vi.spyOn(router, 'push')

    await rows(wrapper)[0].find('[data-test="done-title"]').trigger('click')
    await flushPromises()

    // asserting only the resulting route would pass even if the row handler
    // fired too; the call count is what verifies @click.stop
    expect(push).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.path).toMatch(/^\/task\/.+\/edit$/)
  })

  it('opens the task page when the row itself is clicked', async () => {
    await seedDone(projectId, 1, 'T')
    const { wrapper, router } = await mountDone(`?project=${projectId}`)
    await rows(wrapper)[0].trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.path).toMatch(/^\/task\/.+\/edit$/)
  })

  it('keeps an open panel when a filter changes', async () => {
    const { wrapper, router } = await mountDone('?panel=issues&client=all&project=all')

    await wrapper.find('[data-test="done-client"]').setValue('all')
    await flushPromises()

    expect(router.currentRoute.value.query.panel).toBe('issues')
    expect(router.currentRoute.value.query.project).toBe('all')
  })
})
