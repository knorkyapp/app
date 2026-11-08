import { describe, it, expect, afterEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { i18n } from '@/i18n'
import TaskTypeControl from './TaskTypeControl.vue'

describe('TaskTypeControl', () => {
  afterEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('lists every task type as a labelled radio under the given name', () => {
    const wrapper = mount(TaskTypeControl, { props: { name: 'task-type', modelValue: 'timed' } })
    const radios = wrapper.findAll('input[type="radio"]')
    expect(radios.map((r) => r.attributes('value'))).toEqual(['timed', 'todo'])
    expect(radios.every((r) => r.attributes('name') === 'task-type')).toBe(true)
    expect(radios.every((r) => r.attributes('autocomplete') === 'off')).toBe(true)
    expect(wrapper.findAll('label').map((l) => l.text())).toEqual(['Timed', 'To-do'])
    expect(wrapper.find('legend').text()).toBe('Task type')
  })

  it('shows the current type as checked and emits a pick', async () => {
    const wrapper = mount(TaskTypeControl, { props: { name: 'task-type', modelValue: 'timed' } })
    expect((wrapper.find('input[value="timed"]').element as HTMLInputElement).checked).toBe(true)
    await wrapper.find('input[value="todo"]').setValue(true)
    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual(['todo'])
  })

  it('is labelled in German', () => {
    i18n.global.locale.value = 'de'
    const wrapper = mount(TaskTypeControl, { props: { name: 'task-type', modelValue: 'timed' } })
    expect(wrapper.findAll('label').map((l) => l.text())).toEqual(['Mit Zeiterfassung', 'To-do'])
    expect(wrapper.find('legend').text()).toBe('Aufgabenart')
  })
})
