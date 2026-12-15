import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import logoUrl from '@/assets/logo/logo.svg'
import { APP_NAME } from '@/config/app'
import AppBrand from './AppBrand.vue'

describe('AppBrand', () => {
  it('shows the wordmark, named for screen readers', () => {
    const wrapper = mount(AppBrand)
    const mark = wrapper.find('[data-test="brand-wordmark"]')
    expect(mark.attributes('role')).toBe('img')
    expect(mark.attributes('aria-label')).toBe(APP_NAME)
    expect(mark.find('svg').exists()).toBe(true)
    expect(wrapper.find('[data-test="brand-logo"]').exists()).toBe(false)
  })

  it('draws the name in the theme text colour, so it reads on a dark theme', () => {
    const wrapper = mount(AppBrand)
    const fills = wrapper.findAll('svg path').map((p) => p.attributes('fill'))
    expect(fills).toContain('currentColor')
  })

  it('shows only the logo when compact', () => {
    const wrapper = mount(AppBrand, { props: { compact: true } })
    const logo = wrapper.find('[data-test="brand-logo"]')
    expect(logo.element.tagName).toBe('IMG')
    expect(logo.attributes('src')).toBe(logoUrl)
    expect(logo.attributes('alt')).toBe(APP_NAME)
    expect(wrapper.find('[data-test="brand-wordmark"]').exists()).toBe(false)
  })
})
