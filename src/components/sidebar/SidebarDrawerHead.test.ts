import { describe, it, expect, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '@/i18n'
import { useUiStore } from '@/stores/ui'
import SidebarDrawerHead from './SidebarDrawerHead.vue'

function setup() {
  const pinia = createPinia()
  setActivePinia(pinia)
  const ui = useUiStore()
  ui.openDrawer()
  const wrapper = mount(SidebarDrawerHead, { global: { plugins: [pinia] } })
  return { wrapper, ui }
}

describe('SidebarDrawerHead', () => {
  afterEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('shows the wordmark on the left and a close button on the right', () => {
    const { wrapper } = setup()
    const children = wrapper.find('[data-test="sidebar-drawer-head"]').element.children
    expect(children[0].getAttribute('data-test')).toBe('brand-wordmark')
    expect(children[0].querySelector('svg')).not.toBeNull()
    expect(children[children.length - 1].getAttribute('data-test')).toBe('sidebar-close')
  })

  it('closes the panel', async () => {
    const { wrapper, ui } = setup()
    await wrapper.find('[data-test="sidebar-close"]').trigger('click')
    expect(ui.drawerOpen).toBe(false)
  })

  it('names the close button, in German too', () => {
    i18n.global.locale.value = 'de'
    const { wrapper } = setup()
    expect(wrapper.find('[data-test="sidebar-close"]').attributes('aria-label')).toBe(
      'Menü schließen',
    )
    expect(wrapper.find('[data-test="sidebar-close"]').attributes('title')).toBeUndefined()
  })
})
