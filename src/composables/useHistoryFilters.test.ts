import { describe, it, expect, beforeEach } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { useProjectsStore } from '@/stores/projects'
import type { Project } from '@/domain/types'
import { useHistoryFilters } from './useHistoryFilters'

const page = { render: () => null }
let filters!: ReturnType<typeof useHistoryFilters>

async function start(path: string): Promise<Router> {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: page },
      { path: '/history', component: page },
    ],
  })
  await router.push('/')
  await router.push(path)
  await router.isReady()
  mount(
    defineComponent({
      setup() {
        filters = useHistoryFilters({ from: () => '2026-12-14', to: () => '2026-12-21' })
        return () => null
      },
    }),
    { global: { plugins: [router] } },
  )
  return router
}

const settle = async () => {
  await nextTick()
  await flushPromises()
}

describe('useHistoryFilters', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useProjectsStore().lookup = new Map([
      ['p1', { id: 'p1', clientId: 'c1' } as Project],
      ['p2', { id: 'p2', clientId: 'c2' } as Project],
    ])
  })

  it('reads the range and filters from the address, else this week and everything', async () => {
    await start('/history?from=2026-11-01&to=2026-11-30&client=c1&project=p1')
    expect(filters.fromDate.value).toBe('2026-11-01')
    expect(filters.toDate.value).toBe('2026-11-30')
    expect(filters.clientId.value).toBe('c1')
    expect(filters.projectId.value).toBe('p1')
    await start('/history')
    expect(filters.fromDate.value).toBe('2026-12-14')
    expect(filters.clientId.value).toBe('')
  })

  it('a client or project picked is a history step', async () => {
    const router = await start('/history')
    filters.clientId.value = 'c1'
    await settle()
    filters.projectId.value = 'p1'
    await settle()
    expect(router.currentRoute.value.query).toEqual({ client: 'c1', project: 'p1' })
    router.back()
    await settle()
    expect(filters.projectId.value).toBe('')
    expect(filters.clientId.value).toBe('c1')
  })

  it('another client drops a project not its own, in the same step', async () => {
    const router = await start('/history?client=c1&project=p1')
    filters.clientId.value = 'c2'
    await settle()
    expect(router.currentRoute.value.query).toEqual({ client: 'c2' })
    router.back()
    await settle()
    expect(router.currentRoute.value.query).toEqual({ client: 'c1', project: 'p1' })
  })

  it('a date typed changes the address without a step per digit', async () => {
    const router = await start('/history')
    filters.fromDate.value = '0202-12-01'
    await settle()
    filters.fromDate.value = '2026-12-01'
    await settle()
    expect(router.currentRoute.value.query).toEqual({ from: '2026-12-01' })
    router.back()
    await settle()
    expect(router.currentRoute.value.path).toBe('/')
  })
})
