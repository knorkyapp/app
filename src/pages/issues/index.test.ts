import { describe, it, expect, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { createRouter, createMemoryHistory, type Router } from 'vue-router'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import { issueProvidersKey, type IssueProvider } from '@/integrations/issues/types'
import { useBreadcrumbsStore } from '@/stores/breadcrumbs'
import IssuesPage from './index.vue'

// unconfigured throughout: these tests are about the page chrome, not the list
function unconfigured(id: IssueProvider['id']): IssueProvider {
  return {
    id,
    configuration: async () => 'noToken',
    search: async () => [],
    suggest: async () => [],
    get: async () => null,
    resolve: async () => [],
  }
}
const providers = { linear: unconfigured('linear'), github: unconfigured('github') }

const router: Router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: '/', component: { template: '<div />' } },
    { path: '/client', component: { template: '<div />' } },
    { path: '/issues', component: IssuesPage },
    { path: '/settings/integrations', component: { template: '<div />' } },
  ],
})

async function mountPage(pinia: Pinia, query: Record<string, string> = {}) {
  await router.push({ path: '/issues', query })
  await router.isReady()
  const wrapper = mount(IssuesPage, {
    global: { plugins: [pinia, router], provide: { [issueProvidersKey as symbol]: providers } },
  })
  await flushPromises()
  return wrapper
}

describe('Issues page', () => {
  let pinia: Pinia

  beforeEach(() => {
    pinia = createPinia()
    setActivePinia(pinia)
    __setRepository(createMemoryAdapter())
  })

  it('renders the page chrome around the shared view', async () => {
    const wrapper = await mountPage(pinia)
    expect(useBreadcrumbsStore().items.map((c) => c.label)).toEqual(['Issues'])
    expect(wrapper.find('h1').text()).toBeTruthy()
    expect(wrapper.find('[data-test="issues-unconfigured"]').exists()).toBe(true)
  })

  // Full-screen, the page frames the same view the side panel does, so it draws
  // the same back control rather than leaving the view stranded a level deep.
  it('draws the back control the view publishes when an issue is open', async () => {
    const wrapper = await mountPage(pinia, { issue: 'uuid-2' })
    const back = wrapper.find('[data-test="issues-back"]')
    expect(back.exists()).toBe(true)
    expect(back.attributes('aria-label')).toBe('Back to issues')

    await back.trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.query.issue).toBeUndefined()
    expect(wrapper.find('[data-test="issues-back"]').exists()).toBe(false)
  })

  it('shows no back control at the top level', async () => {
    const wrapper = await mountPage(pinia)
    expect(wrapper.find('[data-test="issues-back"]').exists()).toBe(false)
  })

  it('collapses back to where the panel was opened from', async () => {
    const wrapper = await mountPage(pinia, { panelFrom: '/client?panel=issues' })
    await wrapper.find('[data-test="issues-collapse"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/client?panel=issues')
  })

  it('falls back to Tasks when there is no origin to return to', async () => {
    const wrapper = await mountPage(pinia)
    await wrapper.find('[data-test="issues-collapse"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/?panel=issues')
  })

  it('rejects a protocol-relative from value and falls back to Tasks', async () => {
    // `//evil.example` reads as a single leading slash but browsers/routers
    // treat it as protocol-relative; a stale or hand-edited query must not
    // be able to navigate the app off itself
    const wrapper = await mountPage(pinia, { panelFrom: '//evil.example' })
    await wrapper.find('[data-test="issues-collapse"]').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/?panel=issues')
  })
})
