import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useViewStore } from '@/stores/view'
import { useBreadcrumbsStore } from '@/stores/breadcrumbs'
import NewWorkspace from './new.vue'

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/settings/workspaces', component: { template: '<div />' } },
    { path: '/workspaces/new', component: NewWorkspace },
  ],
})

async function mountNew(pinia: Pinia) {
  await router.push('/workspaces/new')
  await router.isReady()
  const wrapper = mount(NewWorkspace, { global: { plugins: [pinia, router] } })
  await flushPromises()
  return wrapper
}

describe('New workspace page', () => {
  let pinia: Pinia

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
  })
  afterEach(() => __setRepository(null))

  it('shows the breadcrumb trail', async () => {
    await mountNew(pinia)
    const crumbs = useBreadcrumbsStore().items.map((c) => c.label)
    expect(crumbs).toContain('Workspaces')
    expect(crumbs).toContain('New workspace')
  })

  it('create is disabled until a name is entered', async () => {
    const wrapper = await mountNew(pinia)
    const create = wrapper.find('[data-test="workspace-create"]')
    expect((create.element as HTMLButtonElement).disabled).toBe(true)
    await wrapper.find('[data-test="workspace-name-input"]').setValue('Initech')
    await flushPromises()
    expect((create.element as HTMLButtonElement).disabled).toBe(false)
  })

  it('creates the workspace, selects it, and navigates home', async () => {
    const wrapper = await mountNew(pinia)
    await wrapper.find('[data-test="workspace-name-input"]').setValue('Initech')
    await flushPromises()
    await wrapper.find('[data-test="workspace-create"]').trigger('click')
    await flushPromises()

    const repo = await getRepository()
    const created = (await repo.listWorkspaces()).find((w) => w.name === 'Initech')
    expect(created).toBeTruthy()
    expect(useViewStore().selectedWorkspaceId).toBe(created!.id)
    expect(router.currentRoute.value.path).toBe('/')
  })

  it('pressing Escape returns to the workspaces list without creating', async () => {
    const wrapper = await mountNew(pinia)
    await wrapper.find('[data-test="workspace-name-input"]').trigger('keyup.escape')
    await flushPromises()

    const repo = await getRepository()
    expect(await repo.listWorkspaces()).toHaveLength(0)
    expect(router.currentRoute.value.path).toBe('/settings/workspaces')
  })
})
