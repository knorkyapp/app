import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { enableAutoUnmount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import Dashboard from './dashboard.vue'
import { mountAttached } from '@/components/ui/dialogTesting'
import { page } from '@/components/ui/menuTesting'

// A box's list opens at the end of the page; a page left mounted would leave
// its boxes there for the next test to find.
enableAutoUnmount(afterEach)

let router: Router

/** Two workspaces with an hour each today, and a widget counting the entries. */
async function seed(widget = true) {
  const repo = await getRepository()
  const add = async (name: string) => {
    const w = await repo.createWorkspace({ name, color: '#111111' })
    const c = await repo.createClient({
      name: `${name} client`,
      color: '#ff0000',
      workspaceId: w.id,
    })
    const p = await repo.createProject({
      name: `${name} project`,
      color: '#0000ff',
      clientId: c.id,
      workspaceId: w.id,
    })
    const t = await repo.createTask({ projectId: p.id, title: `${name} task` })
    const end = new Date()
    await repo.createEntry({
      taskId: t.id,
      startTime: new Date(end.getTime() - 60_000).toISOString(),
      endTime: end.toISOString(),
    })
    return { w, c, p }
  }
  const home = await add('Home')
  const work = await add('Work')
  if (widget) {
    await repo.createDashboardWidget({
      title: 'Entries today',
      layout: { x: 0, y: 0, w: 4, h: 2 },
      catalogVersion: 1,
      spec: {
        root: 'm',
        elements: {
          m: {
            type: 'Metric',
            props: {
              label: 'Entries',
              measure: 'entries',
              source: { kind: 'report', range: 'today', groupBy: ['client'] },
            },
          },
        },
      },
    })
  }
  return { home, work }
}

async function open(query: Record<string, string> = {}): Promise<VueWrapper> {
  await router.push({ path: '/dashboard', query })
  const wrapper = mountAttached(Dashboard, {
    global: { plugins: [router], stubs: { SelectPill: false } },
  })
  await flushPromises()
  return wrapper
}

const count = (w: VueWrapper) => w.get('.metric-value').text()
async function pick(w: VueWrapper, box: string, label: string) {
  await w.find(`[data-test="report-${box}"]`).trigger('click')
  await flushPromises() // the popover renders its content a tick later
  const option = page()
    .findAll(`[data-test="report-${box}-opt"]`)
    .find((o) => o.text() === label)
  await option!.trigger('click')
  await flushPromises()
}

describe('Dashboard page', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/dashboard', component: Dashboard }],
    })
  })

  it('filters every widget by the workspace, client and project boxes of Reports', async () => {
    const { work } = await seed()
    const w = await open()
    expect(count(w)).toBe('2')

    await pick(w, 'workspace', 'Work')
    expect(router.currentRoute.value.query).toEqual({ workspace: work.w.id })
    expect(count(w)).toBe('1')

    // a client's projects are offered once the client is picked, as on Reports
    await pick(w, 'client', 'Work client')
    await pick(w, 'project', 'Work project')
    expect(router.currentRoute.value.query).toEqual({
      workspace: work.w.id,
      client: work.c.id,
      project: work.p.id,
    })
    expect(count(w)).toBe('1')

    await pick(w, 'workspace', 'All workspaces')
    expect(router.currentRoute.value.query).toEqual({})
    expect(count(w)).toBe('2')
  })

  it('keeps the rest of the address, an open panel, when the filter changes', async () => {
    await seed()
    const w = await open({ panel: 'ai-chat' })
    await pick(w, 'workspace', 'Home')
    expect(router.currentRoute.value.query).toMatchObject({ panel: 'ai-chat' })
  })

  it('opens with the filter the address names, as a bookmark keeps it', async () => {
    const { home } = await seed()
    const w = await open({ client: home.c.id })
    expect(w.find('[data-test="report-client"]').text()).toContain('Home client')
    expect(count(w)).toBe('1')
  })

  it('shows no filter while there are no widgets to filter', async () => {
    await seed(false)
    const w = await open()
    expect(w.find('[data-test="dashboard-empty"]').exists()).toBe(true)
    expect(w.find('[data-test="report-client"]').exists()).toBe(false)
  })
})
