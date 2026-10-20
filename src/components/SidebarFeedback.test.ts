import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import SidebarFeedback from './SidebarFeedback.vue'

function mountWith(collapsed: boolean) {
  setActivePinia(createPinia())
  return mount(SidebarFeedback, { props: { collapsed }, attachTo: document.body })
}

describe('SidebarFeedback', () => {
  it('opens the feedback dialog', async () => {
    const wrapper = mountWith(false)
    expect(wrapper.text()).toContain('Send feedback')
    expect(document.querySelector('[data-test="feedback-dialog"]')).toBeNull()

    await wrapper.find('[data-test="sidebar-feedback"]').trigger('click')

    expect(document.querySelector('[data-test="feedback-dialog"]')).not.toBeNull()
    wrapper.unmount()
  })

  it('shows only the icon, still named, when the sidebar is collapsed', () => {
    const button = mountWith(true).find('[data-test="sidebar-feedback"]')
    expect(button.text()).toBe('')
    expect(button.attributes('aria-label')).toBe('Send feedback')
  })
})
