import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import CopyButton from './CopyButton.vue'

describe('CopyButton', () => {
  let writeText: ReturnType<typeof vi.fn>

  beforeEach(() => {
    writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
  })

  it('copies its text to the clipboard on click', async () => {
    const wrapper = mount(CopyButton, { props: { text: 'Build login', label: 'Copy' } })
    await wrapper.find('[data-test="copy-btn"]').trigger('click')
    await flushPromises()
    expect(writeText).toHaveBeenCalledWith('Build login')
  })

  it('exposes the label as title/aria-label', () => {
    const wrapper = mount(CopyButton, { props: { text: 'x', label: 'Copy task name' } })
    const btn = wrapper.find('[data-test="copy-btn"]')
    expect(btn.attributes('title')).toBe('Copy task name')
    expect(btn.attributes('aria-label')).toBe('Copy task name')
  })

  it('does not throw when the clipboard API is unavailable', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true })
    const wrapper = mount(CopyButton, { props: { text: 'x' } })
    await wrapper.find('[data-test="copy-btn"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-test="copy-btn"]').exists()).toBe(true)
  })
})
