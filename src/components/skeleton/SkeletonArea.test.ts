import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import { h } from 'vue'
import SkeletonArea from './SkeletonArea.vue'
import SkeletonBone from './SkeletonBone.vue'

describe('SkeletonArea', () => {
  it('says "loading" once to a screen reader, and hides its grey shapes', () => {
    const wrapper = mount(SkeletonArea, {
      slots: { default: () => [h(SkeletonBone, { width: '40%' }), h(SkeletonBone)] },
    })
    const area = wrapper.get('[data-test="skeleton"]')
    expect(area.attributes('role')).toBe('status')
    expect(area.text()).toBe('Loading…')
    expect(wrapper.get('.skeleton-shapes').attributes('aria-hidden')).toBe('true')
    expect(wrapper.findAll('.skeleton-bone')).toHaveLength(2)
  })
})

describe('SkeletonBone', () => {
  it('takes the size of what it stands for', () => {
    const wrapper = mount(SkeletonBone, { props: { width: '12rem', height: '1.5rem' } })
    const style = wrapper.get('.skeleton-bone').attributes('style')
    expect(style).toContain('width: 12rem')
    expect(style).toContain('height: 1.5rem')
  })
})
