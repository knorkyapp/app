import { describe, it, expect, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import DurationInput from './DurationInput.vue'

const M = 60_000

function mountField(props: Record<string, unknown> = {}) {
  const wrapper = mount(DurationInput, {
    props: {
      modelValue: null,
      label: 'Duration',
      'onUpdate:modelValue': (ms: number | null) => wrapper.setProps({ modelValue: ms }),
      ...props,
    },
  })
  return { wrapper, field: wrapper.find('[data-test="duration-field"]') }
}
const lastValue = (w: ReturnType<typeof mountField>['wrapper']) =>
  w.emitted('update:modelValue')?.at(-1)?.[0]

describe('DurationInput', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    const settings = useSettingsStore()
    settings.locale = 'en'
    settings.durationFormat = 'hm'
  })

  it('says what it reads while typing, and holds it as whole minutes', async () => {
    const { wrapper, field } = mountField()
    await field.trigger('focus')
    await field.setValue('1h30')

    expect(wrapper.find('[data-test="duration-said"]').text()).toBe('= 1 h 30 min')
    expect(lastValue(wrapper)).toBe(90 * M)
  })

  it('shows a value set from outside while it holds the cursor, but not over what is typed', async () => {
    const { wrapper, field } = mountField({ modelValue: 0 })
    const text = () => (field.element as HTMLInputElement).value
    await field.trigger('focus')
    await wrapper.setProps({ modelValue: 20 * M })
    expect(text()).toBe('20m')

    await field.setValue('1h')
    await wrapper.setProps({ modelValue: 45 * M })
    expect(text()).toBe('1h')

    // after leaving the field, an outside value shows again
    await field.trigger('blur')
    await wrapper.setProps({ modelValue: 30 * M })
    expect(text()).toBe('30m')
  })

  it('rewrites the text in the format the app shows on leaving', async () => {
    useSettingsStore().durationFormat = 'clock'
    const { wrapper, field } = mountField()
    await field.trigger('focus')
    await field.setValue('1,5')
    await field.trigger('blur')

    expect((field.element as HTMLInputElement).value).toBe('1:30')
    expect(wrapper.find('[data-test="duration-said"]').text()).toBe('')
  })

  it('shows what is wrong only once the user leaves the field, tied to it', async () => {
    const { wrapper, field } = mountField()
    await field.trigger('focus')
    await field.setValue('1:75')
    expect(wrapper.find('[data-test="duration-error"]').exists()).toBe(false)
    expect(wrapper.props('modelValue')).toBeNull()

    await field.trigger('blur')
    const error = wrapper.find('[data-test="duration-error"]')
    expect(error.text()).toContain('minutes go up to 59')
    expect(field.attributes('aria-invalid')).toBe('true')
    expect(field.attributes('aria-describedby')).toContain(error.attributes('id'))
  })

  it('keeps a form from saving when Enter is pressed on text it cannot read', async () => {
    const { field } = mountField()
    await field.setValue('soon')
    const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })
    field.element.dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(true)
  })

  it('steps by 15 minutes with the arrow keys, an hour with Shift, never below 0', async () => {
    const { wrapper, field } = mountField({ modelValue: 60 * M })
    await field.trigger('keydown', { key: 'ArrowUp' })
    expect(lastValue(wrapper)).toBe(75 * M)
    await field.trigger('keydown', { key: 'ArrowUp', shiftKey: true })
    expect(lastValue(wrapper)).toBe(135 * M)

    await field.setValue('0:10')
    await field.trigger('keydown', { key: 'ArrowDown' })
    expect(lastValue(wrapper)).toBe(0)
  })

  it('adds a chip to what is there, and clears', async () => {
    const { wrapper, field } = mountField({ modelValue: 30 * M })
    const chips = wrapper.findAll('[data-test="duration-chip"]')
    expect(chips.map((c) => c.text())).toEqual(['+15 min', '+30 min', '+1 h'])

    await chips[2].trigger('click')
    expect(lastValue(wrapper)).toBe(90 * M)
    await wrapper.find('[data-test="duration-clear"]').trigger('click')
    expect((field.element as HTMLInputElement).value).toBe('')
    expect(lastValue(wrapper)).toBeNull()
  })

  it('refuses no time where some is needed', async () => {
    const { wrapper, field } = mountField({ allowZero: false })
    await field.setValue('0')
    await field.trigger('blur')
    expect(wrapper.find('[data-test="duration-error"]').text()).toBe('Enter more than 0 minutes.')
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('shows a value its owner sets', async () => {
    const { wrapper, field } = mountField({ modelValue: 45 * M })
    expect((field.element as HTMLInputElement).value).toBe('45m')
    await wrapper.setProps({ modelValue: 2 * 60 * M })
    expect((field.element as HTMLInputElement).value).toBe('2h 0m')
  })
})
