import { describe, expect, it } from 'vitest'
import { defineComponent, ref } from 'vue'
import { mount } from '@vue/test-utils'
import BaseSwitch from './BaseSwitch.vue'
import { isDisabled, isOn } from './switchTesting'

// A setting's row: the label wraps the switch, as SettingRow does.
const Row = defineComponent({
  components: { BaseSwitch },
  props: { disabled: Boolean },
  setup() {
    return { on: ref(false) }
  },
  template: `<label><span data-test="text">Breaks</span>
    <BaseSwitch v-model="on" name="breaks" data-test="sw" :disabled="disabled" /></label>`,
})

describe('BaseSwitch', () => {
  it('is a switch a click turns on and off', async () => {
    const w = mount(Row, { attachTo: document.body })
    const sw = w.get('[data-test="sw"]')
    expect(isOn(sw)).toBe(false)
    await sw.trigger('click')
    expect(isOn(sw)).toBe(true)
    expect((w.vm as unknown as { on: boolean }).on).toBe(true)
    await sw.trigger('click')
    expect(isOn(sw)).toBe(false)
    w.unmount()
  })

  it("turns with a click on its row's text, a bigger target on a phone", async () => {
    const w = mount(Row, { attachTo: document.body })
    ;(w.get('[data-test="text"]').element as HTMLElement).click()
    await w.vm.$nextTick()
    expect(isOn(w.get('[data-test="sw"]'))).toBe(true)
    w.unmount()
  })

  it('does not turn while disabled', async () => {
    const w = mount(Row, { props: { disabled: true }, attachTo: document.body })
    const sw = w.get('[data-test="sw"]')
    expect(isDisabled(sw)).toBe(true)
    await sw.trigger('click')
    expect(isOn(sw)).toBe(false)
    w.unmount()
  })
})
