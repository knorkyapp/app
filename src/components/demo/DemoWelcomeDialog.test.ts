import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import DemoWelcomeDialog from './DemoWelcomeDialog.vue'
import { mountAttached, pressEscape, pressTab, settle } from '@/components/ui/dialogTesting'

const tryOut = vi.fn()
const tryWithDemo = vi.fn()
const signIn = vi.fn()
vi.mock('@/composables/useDemoMode', () => ({
  useDemoMode: () => ({ tryOut, tryWithDemo, signIn }),
}))

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)
afterEach(() => {
  document.body.innerHTML = ''
})
beforeEach(() => {
  setActivePinia(createPinia())
  tryOut.mockReset()
  tryWithDemo.mockReset()
  signIn.mockReset()
})

async function open() {
  const wrapper = mountAttached(DemoWelcomeDialog)
  await settle()
  return wrapper
}

describe('DemoWelcomeDialog', () => {
  it('is a dialog named by its welcome, with the cursor on "create an account"', async () => {
    const wrapper = await open()
    const dlg = document.querySelector('[role="dialog"]')!
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent).toContain(
      'Welcome to',
    )
    expect(document.activeElement).toBe(wrapper.get('[data-test="demo-welcome-register"]').element)
  })

  it('keeps Tab inside, in both directions', async () => {
    const wrapper = await open()
    const first = wrapper.get('[data-test="demo-welcome-register"]').element as HTMLElement
    const last = wrapper.get('[data-test="demo-welcome-try"]').element as HTMLElement
    last.focus()
    pressTab(last)
    expect(document.activeElement).toBe(first)
    pressTab(first, { shift: true })
    expect(document.activeElement).toBe(last)
  })

  it('tries it out on Escape, as it did before', async () => {
    const wrapper = await open()
    pressEscape(wrapper.get('[data-test="demo-welcome-sign-in"]').element)
    await settle()
    expect(tryOut).toHaveBeenCalledTimes(1)
    expect(signIn).not.toHaveBeenCalled()
  })

  it('does not try it out on a click on the backdrop', async () => {
    await open()
    document
      .querySelector('.app-dialog-overlay')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await settle()
    expect(tryOut).not.toHaveBeenCalled()
    expect(document.querySelector('[data-test="demo-welcome"]')).not.toBeNull()
  })

  it('signs in or registers from its buttons', async () => {
    const wrapper = await open()
    await wrapper.get('[data-test="demo-welcome-register"]').trigger('click')
    await wrapper.get('[data-test="demo-welcome-sign-in"]').trigger('click')
    expect(signIn.mock.calls).toEqual([['register'], ['sign-in']])
  })

  it('tries it out with demo data from its own button, and only that', async () => {
    const wrapper = await open()
    await wrapper.get('[data-test="demo-welcome-try-demo"]').trigger('click')
    expect(tryWithDemo).toHaveBeenCalledTimes(1)
    expect(tryOut).not.toHaveBeenCalled()
  })
})
