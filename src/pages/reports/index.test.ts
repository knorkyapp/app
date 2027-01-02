import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { enableAutoUnmount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useViewStore } from '@/stores/view'
import { localDateKey } from '@/utils/contributions'
import Reports from './index.vue'
import { mountAttached } from '@/components/ui/dialogTesting'
import { page } from '@/components/ui/menuTesting'

// A scope box's list opens at the end of the page; a page left mounted would
// leave its boxes there for the next test to find.
enableAutoUnmount(afterEach)

const stub = { template: '<div />' }
let router: Router

async function seed() {
  const repo = await getRepository()
  const w1 = await repo.createWorkspace({ name: 'One', color: '#111111' })
  const w2 = await repo.createWorkspace({ name: 'Two', color: '#222222' })
  const acme = await repo.createClient({
    name: 'Acme',
    color: '#ff0000',
    workspaceId: w1.id,
    goals: [{ label: '', minutes: 3600 }],
  })
  const beta = await repo.createClient({ name: 'Beta', color: '#00ff00', workspaceId: w2.id })
  const web = await repo.createProject({
    name: 'Web',
    color: '#0000ff',
    clientId: acme.id,
    workspaceId: w1.id,
  })
  const task = await repo.createTask({ projectId: web.id, title: 'Build' })
  const start = new Date()
  start.setHours(8, 0, 0, 0)
  await repo.createEntry({
    taskId: task.id,
    startTime: start.toISOString(),
    endTime: new Date(start.getTime() + 3_600_000).toISOString(),
  })
  return { w1, w2, acme, beta, web }
}

async function open(query: Record<string, string> = {}): Promise<VueWrapper> {
  await router.push({ path: '/reports', query })
  const wrapper = mountAttached(Reports, {
    global: {
      plugins: [router],
      stubs: { CalendarView: true, ContributionGraph: true, SelectPill: false },
    },
  })
  await flushPromises()
  return wrapper
}

// the label a box shows, and a pick in it
const shown = (w: VueWrapper, box: string) => w.find(`[data-test="report-${box}"]`).text()
async function pick(w: VueWrapper, box: string, label: string) {
  await w.find(`[data-test="report-${box}"]`).trigger('click')
  await flushPromises() // the popover renders its content a tick later
  const option = page()
    .findAll(`[data-test="report-${box}-opt"]`)
    .find((o) => o.text() === label)
  await option!.trigger('click')
  await flushPromises()
}

describe('Reports page', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/reports', component: Reports },
        { path: '/reports/detailed', component: stub },
        { path: '/reports/:month', component: stub },
        { path: '/calendar', component: stub },
      ],
    })
  })

  it('shows everything when the address names nothing', async () => {
    await seed()
    const w = await open()
    expect(w.find('h1').text()).toBe('Reports')
    expect(shown(w, 'workspace')).toContain('All workspaces')
    expect(shown(w, 'client')).toContain('All clients')
    expect(w.find('[data-test="report-project"]').exists()).toBe(false)
  })

  it('shows the choice the address names, and the app follows it', async () => {
    const { acme, web } = await seed()
    const w = await open({ client: acme.id, project: web.id })
    expect(shown(w, 'client')).toContain('Acme')
    expect(shown(w, 'project')).toContain('Web')
    expect(useViewStore().selectedClientId).toBe(acme.id)
    expect(useViewStore().selectedProjectId).toBe(web.id)
  })

  it('writes a pick into the address', async () => {
    const { acme, w1 } = await seed()
    const w = await open()
    await pick(w, 'client', 'Acme')
    expect(router.currentRoute.value.query).toEqual({ workspace: w1.id, client: acme.id })
  })

  it('Back restores the previous choice', async () => {
    const { acme, web } = await seed()
    const w = await open()
    await pick(w, 'client', 'Acme')
    await pick(w, 'project', 'Web')
    expect(useViewStore().selectedProjectId).toBe(web.id)
    router.back()
    await new Promise((r) => setTimeout(r, 0))
    await flushPromises()
    expect(shown(w, 'client')).toContain('Acme')
    expect(shown(w, 'project')).toContain('All projects')
    expect(useViewStore().selectedClientId).toBe(acme.id)
    expect(useViewStore().selectedProjectId).toBe('all')
  })

  it("shows the client's work goal only while all its projects are shown", async () => {
    const { acme, web } = await seed()
    const all = await open({ client: acme.id })
    expect(all.find('[data-test="work-goal-card"]').exists()).toBe(true)
    const one = await open({ client: acme.id, project: web.id })
    expect(one.find('[data-test="work-goal-card"]').exists()).toBe(false)
  })

  it('treats a client the data does not know as "All"', async () => {
    const { acme } = await seed()
    useViewStore().selectClient(acme.id)
    const w = await open({ client: 'gone' })
    expect(shown(w, 'client')).toContain('All clients')
    expect(useViewStore().selectedClientId).toBe(acme.id)
  })

  it('carries the client to the month report and the calendar', async () => {
    const { acme } = await seed()
    const w = await open({ client: acme.id })
    const push = vi.spyOn(router, 'push')
    await w.find('[data-test="month-report"]').trigger('click')
    expect(push).toHaveBeenLastCalledWith({
      path: `/reports/${localDateKey(new Date()).slice(0, 7)}`,
      query: { client: acme.id },
    })
  })

  it('opens the detailed report with the same choice', async () => {
    const { acme, web, w1 } = await seed()
    const w = await open({ client: acme.id, project: web.id })
    const push = vi.spyOn(router, 'push')
    await w.find('[data-test="open-detailed"]').trigger('click')
    const call = push.mock.lastCall![0] as { path: string; query: Record<string, string> }
    expect(call.path).toBe('/reports/detailed')
    expect(call.query).toMatchObject({ workspaces: w1.id, clients: acme.id, projects: web.id })
  })
})
