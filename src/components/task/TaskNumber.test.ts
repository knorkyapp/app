import { describe, it, expect, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { i18n } from '@/i18n'
import TaskNumber from './TaskNumber.vue'

afterEach(() => {
  i18n.global.locale.value = 'en'
})

describe('TaskNumber', () => {
  it('shows #12 to the eye and "Task 12" to a screen reader', () => {
    const wrapper = mount(TaskNumber, { props: { n: 12 } })
    const visible = wrapper.get('[aria-hidden="true"]')
    expect(visible.text()).toBe('#12')
    expect(wrapper.get('.sr-only').text()).toBe('Task 12')
  })

  it('says it in German', () => {
    i18n.global.locale.value = 'de'
    const wrapper = mount(TaskNumber, { props: { n: 12 } })
    expect(wrapper.get('.sr-only').text()).toBe('Aufgabe 12')
  })
})
