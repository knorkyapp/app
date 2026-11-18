import { describe, it, expect } from 'vitest'
import { defineComponent, ref } from 'vue'
import { mount } from '@vue/test-utils'
import BaseButton from './BaseButton.vue'

describe('BaseButton', () => {
  it('is a plain button that does not submit a form unless asked', async () => {
    let submits = 0
    const Form = defineComponent({
      components: { BaseButton },
      setup: () => ({ onSubmit: () => submits++ }),
      template: `<form @submit.prevent="onSubmit">
        <BaseButton data-test="other">Other</BaseButton>
        <BaseButton type="submit" data-test="save">Save</BaseButton>
      </form>`,
    })
    const w = mount(Form, { attachTo: document.body })
    expect(w.get('[data-test="other"]').attributes('type')).toBe('button')
    await w.get('[data-test="other"]').trigger('click')
    expect(submits).toBe(0)
    const save = w.get('[data-test="save"]').element as HTMLButtonElement
    save.click()
    expect(submits).toBe(1)
    w.unmount()
  })

  it('draws a secondary, medium button by default', () => {
    const w = mount(BaseButton, { slots: { default: 'Go' } })
    expect(w.element.tagName).toBe('BUTTON')
    expect(w.classes()).toEqual(['base-btn', 'base-btn--secondary', 'base-btn--md'])
    expect(w.text()).toBe('Go')
  })

  it('takes a variant, a size, and a square shape for an icon', () => {
    const w = mount(BaseButton, { props: { variant: 'danger', size: 'sm', icon: true } })
    expect(w.classes()).toEqual(
      expect.arrayContaining(['base-btn--danger', 'base-btn--sm', 'base-btn--icon']),
    )
  })

  it('draws no look of its own when plain, keeping the screen’s class', () => {
    const w = mount(BaseButton, { props: { variant: 'plain' }, attrs: { class: 'row' } })
    expect(w.classes()).toEqual(['row'])
  })

  it('passes attributes and listeners on to the button', async () => {
    let clicks = 0
    const w = mount(BaseButton, {
      attrs: { 'aria-label': 'Close', 'data-test': 'close', onClick: () => clicks++ },
    })
    expect(w.attributes('aria-label')).toBe('Close')
    expect(w.attributes('data-test')).toBe('close')
    await w.trigger('click')
    expect(clicks).toBe(1)
    expect(mount(BaseButton, { attrs: { disabled: true } }).attributes('disabled')).toBeDefined()
  })

  it('can be focused by a parent, and hands over its element', () => {
    const Host = defineComponent({
      components: { BaseButton },
      setup: () => ({ btn: ref<InstanceType<typeof BaseButton> | null>(null) }),
      template: `<BaseButton ref="btn">Go</BaseButton>`,
    })
    const w = mount(Host, { attachTo: document.body })
    const btn = (w.vm as unknown as { btn: InstanceType<typeof BaseButton> }).btn
    btn.focus()
    expect(document.activeElement).toBe(w.element)
    expect(btn.el).toBe(w.element)
    w.unmount()
  })
})
