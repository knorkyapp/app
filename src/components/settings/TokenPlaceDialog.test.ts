import { describe, it, expect, afterEach } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import TokenPlaceDialog from './TokenPlaceDialog.vue'
import { mountAttached, pressEscape, pressTab, settle } from '@/components/ui/dialogTesting'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)
afterEach(() => {
  document.body.innerHTML = ''
})

async function openFrom(opener: HTMLElement) {
  document.body.appendChild(opener)
  opener.focus()
  const wrapper = mountAttached(TokenPlaceDialog)
  await settle()
  return wrapper
}

describe('TokenPlaceDialog', () => {
  it('is a dialog named by its title, with the cursor on "only on this device"', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const dlg = document.querySelector('[role="dialog"]')!
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent).toBe(
      'Where should the token be kept?',
    )
    expect(document.activeElement).toBe(wrapper.get('[data-test="token-place-device"]').element)
  })

  it('answers with the place chosen', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    await wrapper.get('[data-test="token-place-account"]').trigger('click')
    await wrapper.get('[data-test="token-place-device"]').trigger('click')
    expect(wrapper.emitted('choose')).toEqual([['account'], ['device']])
  })

  it('keeps Tab inside, in both directions', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    const first = wrapper.get('[data-test="token-place-device"]').element as HTMLElement
    const last = wrapper.get('[data-test="token-place-cancel"]').element as HTMLElement
    last.focus()
    pressTab(last)
    expect(document.activeElement).toBe(first)
    pressTab(first, { shift: true })
    expect(document.activeElement).toBe(last)
  })

  it('cancels on Escape and gives the focus back to what opened it', async () => {
    const opener = document.createElement('button')
    const wrapper = await openFrom(opener)
    pressEscape(wrapper.get('[data-test="token-place-account"]').element)
    await settle()
    expect(wrapper.emitted('cancel')).toHaveLength(1)
    expect(wrapper.emitted('choose')).toBeUndefined()
    wrapper.unmount()
    expect(document.activeElement).toBe(opener)
  })

  it('does not cancel on a click on the backdrop, as before', async () => {
    const wrapper = await openFrom(document.createElement('button'))
    await wrapper.get('[data-test="token-place-overlay"]').trigger('click')
    expect(wrapper.emitted('cancel')).toBeUndefined()
  })
})
