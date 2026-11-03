import { describe, it, expect, afterEach } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import ApiKeyCreatedDialog from './ApiKeyCreatedDialog.vue'
import { mountAttached, pressEscape, pressTab, settle } from '@/components/ui/dialogTesting'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)
afterEach(() => {
  document.body.innerHTML = ''
})

async function openFrom(opener: HTMLElement) {
  document.body.appendChild(opener)
  opener.focus()
  const wrapper = mountAttached(ApiKeyCreatedDialog, { props: { apiKey: 'sk_secret_value' } })
  await settle()
  return wrapper
}

describe('ApiKeyCreatedDialog', () => {
  it('shows the key once, in a dialog named by its title, with the cursor on Copy', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const dlg = document.querySelector('[role="dialog"]')!
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent).toBe(
      'Your new API key',
    )
    expect(wrapper.get('[data-test="api-key-value"]').text()).toBe('sk_secret_value')
    expect(document.activeElement).toBe(wrapper.get('[data-test="api-key-copy"]').element)
  })

  it('keeps Tab inside, in both directions', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const first = wrapper.get('[data-test="api-key-copy"]').element as HTMLElement
    const last = wrapper.get('[data-test="api-key-created-close"]').element as HTMLElement
    last.focus()
    pressTab(last)
    expect(document.activeElement).toBe(first)
    pressTab(first, { shift: true })
    expect(document.activeElement).toBe(last)
  })

  it('closes on Escape and gives the focus back to what opened it', async () => {
    const opener = document.createElement('button')
    const wrapper = await openFrom(opener)
    pressEscape(wrapper.get('[data-test="api-key-copy"]').element)
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
    expect(document.activeElement).toBe(opener)
  })

  it('closes from Done', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    await wrapper.get('[data-test="api-key-created-close"]').trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('does not forget the key on a stray click on the backdrop', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    document
      .querySelector('.app-dialog-overlay')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await settle()
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(wrapper.find('[data-test="api-key-value"]').exists()).toBe(true)
  })
})
