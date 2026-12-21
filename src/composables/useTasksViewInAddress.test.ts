import { describe, it, expect, beforeEach } from 'vitest'
import { defineComponent, nextTick } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter, type Router } from 'vue-router'
import { useViewStore } from '@/stores/view'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import type { Client } from '@/domain/types'
import { useTasksViewInAddress } from './useTasksViewInAddress'

const page = { render: () => null }

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: page },
      { path: '/my-day', component: page },
    ],
  })
}

async function start(path = '/') {
  const router = makeRouter()
  await router.push(path)
  await router.isReady()
  mount(
    defineComponent({
      setup() {
        useTasksViewInAddress()
        return () => null
      },
    }),
    { global: { plugins: [router] } },
  )
  await flushPromises()
  return router
}

const settle = async () => {
  await nextTick()
  await flushPromises()
}

describe('useTasksViewInAddress', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('a client picked on the tasks page goes into the address as a new step', async () => {
    const router = await start()
    const view = useViewStore()
    view.selectClient('c1')
    await settle()
    expect(router.currentRoute.value.query).toEqual({ client: 'c1' })
    view.selectClient('c2')
    await settle()
    expect(router.currentRoute.value.query).toEqual({ client: 'c2' })
    router.back()
    await settle()
    expect(router.currentRoute.value.query).toEqual({ client: 'c1' })
    expect(view.selectedClientId).toBe('c1')
  })

  it('Back shows the client, project and tab of the step before', async () => {
    const router = await start('/?client=c1')
    const view = useViewStore()
    view.toggleProject('p1')
    await settle()
    view.showTab('notes')
    await settle()
    expect(router.currentRoute.value.query).toEqual({ client: 'c1', project: 'p1', tab: 'notes' })
    router.back()
    await settle()
    expect(view.pageTab).toBe('tasks')
    expect(view.selectedProjectId).toBe('p1')
    router.back()
    await settle()
    expect(view.selectedClientId).toBe('c1')
    expect(view.selectedProjectId).toBe('all')
  })

  it('a project without a client is in the address as loose', async () => {
    const router = await start()
    useViewStore().selectLooseProject('own')
    await settle()
    expect(router.currentRoute.value.query).toEqual({ loose: 'own' })
  })

  it('opening an address shows what it names', async () => {
    await start('/?client=c1&project=p1&tab=notes')
    const view = useViewStore()
    expect(view.selectedClientId).toBe('c1')
    expect(view.selectedProjectId).toBe('p1')
    expect(view.pageTab).toBe('notes')
  })

  it('an address without a choice is filled in, without a step of its own', async () => {
    const router = await start('/my-day')
    const view = useViewStore()
    view.selectClient('c1') // e.g. the sidebar, from another page …
    await router.push('/') // … then on to the tasks page
    await settle()
    expect(router.currentRoute.value.query).toEqual({ client: 'c1' })
    router.back()
    await settle()
    expect(router.currentRoute.value.path).toBe('/my-day')
  })

  it('the first pick on an empty address fills it in, without a step of its own', async () => {
    const router = await start('/my-day')
    await router.push('/')
    await settle()
    useViewStore().selectClient('c1') // the restore at launch
    await settle()
    expect(router.currentRoute.value.query).toEqual({ client: 'c1' })
    router.back()
    await settle()
    expect(router.currentRoute.value.path).toBe('/my-day')
  })

  it('moving off a client that is gone replaces its step, so Back does not land on it again', async () => {
    const clients = useClientsStore()
    clients.items = [{ id: 'c2' } as Client] // c1 was archived
    clients.loaded = true
    useProjectsStore().loaded = true
    const router = await start('/my-day')
    await router.push('/?client=c1')
    await settle()
    useViewStore().selectClient('c2') // the restore picks another one
    await settle()
    expect(router.currentRoute.value.query).toEqual({ client: 'c2' })
    router.back()
    await settle()
    expect(router.currentRoute.value.path).toBe('/my-day')
  })

  it('a change made on another page leaves that page’s address alone', async () => {
    const router = await start('/my-day')
    useViewStore().selectClient('c1')
    await settle()
    expect(router.currentRoute.value.fullPath).toBe('/my-day')
  })

  it('keeps the rest of the address, such as an open panel', async () => {
    const router = await start('/?client=c1&panel=notes')
    useViewStore().selectClient('c2')
    await settle()
    expect(router.currentRoute.value.query).toEqual({ client: 'c2', panel: 'notes' })
  })
})
