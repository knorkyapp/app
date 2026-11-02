import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useAccountStore, type Account } from '@/stores/account'
import { useToastsStore } from '@/stores/toasts'
import type { FeedbackPayload } from '@/feedback/send'
import FeedbackDialog from './FeedbackDialog.vue'
import { pressEscape, pressTab, settle } from './ui/dialogTesting'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

const sent: FeedbackPayload[] = []
let refuse: 'unreachable' | 'refused' | null = null
vi.mock('@/feedback/send', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/feedback/send')>()
  return {
    ...real,
    sendFeedback: vi.fn(async (payload: FeedbackPayload) => {
      if (refuse) throw new real.FeedbackError(refuse, refuse)
      sent.push(payload)
    }),
  }
})

const ACCOUNT: Account = {
  endpoint: 'https://auth.example.com/oidc',
  subject: 'u-123',
  email: 'ada@example.com',
  name: 'Ada Lovelace',
}

function mountAs(who: Account | null) {
  setActivePinia(createPinia())
  useAccountStore().account = who
  return mount(FeedbackDialog, { attachTo: document.body })
}

async function write(wrapper: ReturnType<typeof mountAs>, text: string) {
  await wrapper.find('[data-test="feedback-message"]').setValue(text)
}

async function send(wrapper: ReturnType<typeof mountAs>) {
  await wrapper.find('form').trigger('submit')
  await flushPromises()
}

describe('FeedbackDialog', () => {
  beforeEach(() => {
    sent.length = 0
    refuse = null
  })

  it('sends with the name and email of who is signed in', async () => {
    const wrapper = mountAs(ACCOUNT)
    expect(wrapper.find('[data-test="feedback-note"]').text()).toContain('ada@example.com')

    await write(wrapper, 'Love the timer')
    await send(wrapper)

    expect(sent).toHaveLength(1)
    expect(sent[0].message).toBe('Love the timer')
    expect(sent[0].from).toEqual({ email: 'ada@example.com', name: 'Ada Lovelace' })
    expect(useToastsStore().items.map((t) => t.message)).toEqual(['Thank you for your feedback.'])
    expect(wrapper.emitted('close')).toHaveLength(1)
  })

  it('leaves out who sent it when sent anonymously', async () => {
    const wrapper = mountAs(ACCOUNT)
    await wrapper.find('[data-test="feedback-anonymous"]').setValue(true)
    expect(wrapper.find('[data-test="feedback-note"]').text()).toContain('without your name')

    await write(wrapper, 'Something is off')
    await send(wrapper)

    expect(sent[0].from).toBeNull()
  })

  it('sends signed out without a name, and offers no anonymous choice', async () => {
    const wrapper = mountAs(null)
    expect(wrapper.find('[data-test="feedback-anonymous"]').exists()).toBe(false)
    expect(wrapper.find('[data-test="feedback-note"]').text()).toContain('Sign in')

    await write(wrapper, 'Hello')
    await send(wrapper)

    expect(sent[0].from).toBeNull()
  })

  it('sends nothing while the message is empty', async () => {
    const wrapper = mountAs(ACCOUNT)
    await write(wrapper, '   ')

    expect(wrapper.find('[data-test="feedback-send"]').attributes('disabled')).toBeDefined()
    await send(wrapper)
    expect(sent).toHaveLength(0)
  })

  it('keeps the message and says so when it could not be sent', async () => {
    refuse = 'unreachable'
    const wrapper = mountAs(ACCOUNT)
    await write(wrapper, 'Keep me')
    await send(wrapper)

    expect(wrapper.find('[data-test="feedback-failed"]').text()).toContain('Check your connection')
    expect(
      (wrapper.find('[data-test="feedback-message"]').element as HTMLTextAreaElement).value,
    ).toBe('Keep me')
    expect(wrapper.emitted('close')).toBeUndefined()
  })

  it('does not blame the connection when the server answered with a refusal', async () => {
    refuse = 'refused'
    const wrapper = mountAs(ACCOUNT)
    await write(wrapper, 'Keep me')
    await send(wrapper)

    const text = wrapper.find('[data-test="feedback-failed"]').text()
    expect(text).toContain('did not take it')
    expect(text).not.toContain('connection')
  })
})

describe('FeedbackDialog, keyboard', () => {
  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('is a dialog named by its title, with the cursor in the message box', async () => {
    const wrapper = mountAs(null)
    await settle()
    const dlg = wrapper.get('[data-test="feedback-dialog"]').element
    expect(dlg.getAttribute('role')).toBe('dialog')
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent).toBe(
      'Send feedback',
    )
    expect(document.activeElement).toBe(wrapper.get('[data-test="feedback-message"]').element)
  })

  it('keeps Tab inside: past the last button it comes round to the close button', async () => {
    const wrapper = mountAs(null)
    await write(wrapper, 'Hello')
    await settle()
    const sendBtn = wrapper.get('[data-test="feedback-send"]').element as HTMLElement
    sendBtn.focus()
    pressTab(sendBtn)
    expect(document.activeElement).toBe(wrapper.get('[data-test="feedback-close"]').element)
  })

  it('closes on Escape and gives the focus back to what opened it', async () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const wrapper = mountAs(null)
    await settle()
    pressEscape(wrapper.get('[data-test="feedback-message"]').element)
    await settle()
    expect(wrapper.emitted('close')).toHaveLength(1)
    wrapper.unmount()
    expect(document.activeElement).toBe(opener)
  })
})
