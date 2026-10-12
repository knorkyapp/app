import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { APP_NAME } from '@/config/app'
import SidebarBrand from './SidebarBrand.vue'

describe('SidebarBrand', () => {
  it('shows the wordmark, named for screen readers', () => {
    const wrapper = mount(SidebarBrand)
    const mark = wrapper.find('[data-test="sidebar-wordmark"]')
    expect(mark.attributes('role')).toBe('img')
    expect(mark.attributes('aria-label')).toBe(APP_NAME)
    expect(mark.find('svg').exists()).toBe(true)
    expect(wrapper.find('[data-test="sidebar-logo"]').exists()).toBe(false)
  })

  it('draws the name in the theme text colour, so it reads on a dark theme', () => {
    const wrapper = mount(SidebarBrand)
    const fills = wrapper.findAll('svg path').map((p) => p.attributes('fill'))
    expect(fills).toContain('currentColor')
  })

  it('shows only the logo while the sidebar is collapsed', () => {
    const wrapper = mount(SidebarBrand, { props: { collapsed: true } })
    const logo = wrapper.find('[data-test="sidebar-logo"]')
    expect(logo.element.tagName).toBe('IMG')
    expect(logo.attributes('src')).toMatch(/logo\.svg/)
    expect(logo.attributes('alt')).toBe(APP_NAME)
    expect(wrapper.find('[data-test="sidebar-wordmark"]').exists()).toBe(false)
  })
})
