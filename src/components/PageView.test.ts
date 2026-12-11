import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { defineComponent, h, onMounted } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createRouter, createMemoryHistory, useRoute, type Router } from 'vue-router'
import { __resetSettingsBackground, installSettingsBackground } from '@/router/settingsModal'
import PageView from './PageView.vue'

let mounts = 0
// A page that reads its own address, as a task's page reads its id.
const TaskPage = defineComponent({
  setup() {
    const route = useRoute()
    onMounted(() => mounts++)
    return () =>
      h('p', { 'data-test': 'task' }, `task ${String((route.params as { id?: string }).id)}`)
  },
})
const Home = { render: () => h('p', { 'data-test': 'home' }, 'home') }
const SettingsPage = { render: () => h('p', 'settings') }

function makeRouter(): Router {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', component: Home },
      { path: '/task/:id', component: TaskPage },
      { path: '/settings/:section', component: SettingsPage },
    ],
  })
}

let wrapper: VueWrapper | null = null
afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

async function mountAt(path: string) {
  const router = makeRouter()
  __resetSettingsBackground()
  installSettingsBackground(router)
  await router.push(path)
  await router.isReady()
  wrapper = mount(PageView, { global: { plugins: [router] } })
  await flushPromises()
  return { wrapper, router }
}

describe('PageView', () => {
  beforeEach(() => {
    mounts = 0
  })

  it('shows the current page while the settings are closed', async () => {
    const { wrapper } = await mountAt('/task/42')
    expect(wrapper.text()).toBe('task 42')
  })

  it('keeps the page, at its own address, behind the settings', async () => {
    const { wrapper, router } = await mountAt('/task/42')
    await router.push('/settings/appearance')
    await flushPromises()
    // still the task, still reading its own id, and not built again
    expect(wrapper.text()).toBe('task 42')
    expect(mounts).toBe(1)

    await router.push('/settings/keymap')
    await flushPromises()
    expect(wrapper.text()).toBe('task 42')
    expect(mounts).toBe(1)
  })

  it('puts the start page behind settings opened from an address of their own', async () => {
    const { wrapper } = await mountAt('/settings/appearance')
    expect(wrapper.find('[data-test="home"]').exists()).toBe(true)
  })
})
