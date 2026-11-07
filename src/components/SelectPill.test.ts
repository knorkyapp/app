import { describe, it, expect, afterEach } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import SelectPill from './SelectPill.vue'
import { mountAttached, pressEscape, settle } from './ui/dialogTesting'
import { focusedText, page, press } from './ui/menuTesting'

// A popup left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

const options = [
  { id: 'a', label: 'Acme' },
  { id: 'b', label: 'Beta' },
  { id: 'c', label: 'Corp' },
]

async function openPill(modelValue = 'b') {
  const wrapper = mountAttached(SelectPill, { props: { modelValue, options, testid: 'pill' } })
  const trigger = wrapper.get('[data-test="pill"]')
  ;(trigger.element as HTMLElement).focus()
  await trigger.trigger('click')
  await settle()
  return { wrapper, trigger: trigger.element as HTMLElement }
}

const list = () => page().find('[role="listbox"]')

describe('SelectPill', () => {
  it('opens its options with the focus on the chosen one', async () => {
    const { trigger } = await openPill('b')

    expect(trigger.getAttribute('aria-expanded')).toBe('true')
    expect(
      page()
        .findAll('[data-test="pill-opt"]')
        .map((o) => o.text()),
    ).toEqual(['Acme', 'Beta', 'Corp'])
    expect(focusedText()).toBe('Beta')
    expect(document.activeElement?.getAttribute('aria-selected')).toBe('true')
  })

  it('starts on the first option when none is chosen', async () => {
    await openPill('')
    expect(focusedText()).toBe('Acme')
  })

  it('moves through the options with the arrow keys, round at either end', async () => {
    await openPill('b')

    press('ArrowDown')
    expect(focusedText()).toBe('Corp')
    press('ArrowDown')
    expect(focusedText()).toBe('Acme') // round again
    press('ArrowUp')
    expect(focusedText()).toBe('Corp')
  })

  it('goes to the first and the last option with Home and End', async () => {
    await openPill('b')
    press('End')
    expect(focusedText()).toBe('Corp')
    press('Home')
    expect(focusedText()).toBe('Acme')
  })

  it('is one Tab stop: the chosen option at first, then wherever the arrows went', async () => {
    await openPill('b')
    const stops = () =>
      page()
        .findAll('[data-test="pill-opt"]')
        .map((o) => o.attributes('tabindex'))
    expect(stops()).toEqual(['-1', '0', '-1'])
    // the stop follows the arrow keys, so Shift+Tab leaves from there
    press('ArrowDown')
    await settle()
    expect(stops()).toEqual(['-1', '-1', '0'])
  })

  it('names its list and says the pill opens a list', async () => {
    const wrapper = mountAttached(SelectPill, {
      props: { modelValue: 'b', options, testid: 'pill', label: 'Client' },
    })
    const trigger = wrapper.get('[data-test="pill"]')
    expect(trigger.attributes('aria-haspopup')).toBe('listbox')
    await trigger.trigger('click')
    await settle()
    expect(list().attributes('aria-label')).toBe('Client')
  })

  it('names its list after the placeholder when it has no label', async () => {
    const wrapper = mountAttached(SelectPill, {
      props: { modelValue: '', options, testid: 'pill', placeholder: 'Project' },
    })
    await wrapper.get('[data-test="pill"]').trigger('click')
    await settle()
    expect(list().attributes('aria-label')).toBe('Project')
  })

  it('picks an option, closes, and gives the focus back to the pill', async () => {
    const { wrapper, trigger } = await openPill('b')

    await page().findAll('[data-test="pill-opt"]')[2].trigger('click')
    await settle()

    expect(wrapper.emitted('update:modelValue')).toEqual([['c']])
    expect(list().exists()).toBe(false)
    expect(document.activeElement).toBe(trigger)
  })

  it('closes on Escape without picking, the focus back on the pill', async () => {
    const { wrapper, trigger } = await openPill('b')

    pressEscape(document.activeElement!)
    await settle()

    expect(list().exists()).toBe(false)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(document.activeElement).toBe(trigger)
  })

  it('closes on a press outside it', async () => {
    await openPill('b')
    document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }))
    await settle()
    expect(list().exists()).toBe(false)
  })
})
