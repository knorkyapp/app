import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { __setRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { CHART_SPEC } from '@/ai/testing'
import { useDashboardStore } from '@/stores/dashboard'
import ClientTopSlot from './ClientTopSlot.vue'
import WidgetFrame from './WidgetFrame.vue'

const account = vi.hoisted(() => ({ signedIn: true }))
vi.mock('@/stores/account', () => ({ useAccountStore: () => account }))
vi.mock('./WidgetFrame.vue', () => ({
  __esModule: true,
  __isTeleport: false,
  __isKeepAlive: false,
  default: {
    props: { widget: Object, clientId: String, pinnable: Boolean, pinned: Boolean },
    emits: ['pin'],
    template: '<div />',
  },
}))

const NEW = {
  title: 'Hours',
  spec: CHART_SPEC,
  layout: { x: 0, y: 0, w: 6, h: 3 },
  catalogVersion: 1,
}

function mountSlot() {
  return mount(ClientTopSlot, {
    props: { clientId: 'c1' },
    slots: { default: '<p data-test="goal">goal card</p>' },
  })
}
/** The widget's code is loaded on demand: waits for that too. */
async function settled() {
  await flushPromises()
  await vi.dynamicImportSettled()
  await flushPromises()
}

describe('ClientTopSlot', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    account.signedIn = true
  })

  it('shows the goal card while no widget is pinned', async () => {
    const wrapper = mountSlot()
    await settled()
    expect(wrapper.find('[data-test="goal"]').exists()).toBe(true)
    expect(wrapper.findComponent(WidgetFrame).exists()).toBe(false)
  })

  it("shows the pinned widget for the page's client instead", async () => {
    const dashboard = useDashboardStore()
    const created = await dashboard.widgetStore.create(NEW)
    dashboard.setClientSlot(created.id)
    const wrapper = mountSlot()
    await settled()
    expect(wrapper.find('[data-test="goal"]').exists()).toBe(false)
    const frame = wrapper.findComponent(WidgetFrame)
    expect(frame.props()).toMatchObject({ clientId: 'c1', pinned: true })
    // on the box around it, which stands before the widget's code is there
    expect(wrapper.attributes('style')).toContain('height: 240px')
  })

  it('brings the goal card back when the pin is taken off', async () => {
    const dashboard = useDashboardStore()
    const created = await dashboard.widgetStore.create(NEW)
    dashboard.setClientSlot(created.id)
    const wrapper = mountSlot()
    await settled()
    wrapper.findComponent(WidgetFrame).vm.$emit('pin', created.id, false)
    await settled()
    expect(wrapper.find('[data-test="goal"]').exists()).toBe(true)
  })

  it('keeps the goal card when signed out', async () => {
    const dashboard = useDashboardStore()
    const created = await dashboard.widgetStore.create(NEW)
    dashboard.setClientSlot(created.id)
    account.signedIn = false
    const wrapper = mountSlot()
    await settled()
    expect(wrapper.find('[data-test="goal"]').exists()).toBe(true)
  })
})
