import { describe, it, expect, afterEach } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import ConfirmDialog from './ConfirmDialog.vue'
import { pressEscape, pressTab, settle } from './ui/dialogTesting'

let w: VueWrapper | null = null
afterEach(() => {
  w?.unmount()
  w = null
  document.body.innerHTML = ''
})

async function mountIt(props: Record<string, unknown> = {}) {
  w = mount(ConfirmDialog, {
    props: { title: 'Reopen?', message: 'Are you sure?', confirmLabel: 'Start', ...props },
    attachTo: document.body,
  })
  await settle()
  return w
}

describe('ConfirmDialog', () => {
  it('renders the title, message, and both labels', async () => {
    const w = await mountIt()
    const dlg = w.get('[data-test="confirm-dialog"]')
    expect(dlg.text()).toContain('Reopen?')
    expect(dlg.text()).toContain('Are you sure?')
    expect(w.get('[data-test="confirm-ok"]').text()).toBe('Start')
    expect(w.get('[data-test="confirm-cancel"]').text()).toBe('Cancel')
  })

  it('is an alert dialog named by its title and described by its message', async () => {
    const w = await mountIt()
    const dlg = w.get('[data-test="confirm-dialog"]').element
    expect(dlg.getAttribute('role')).toBe('alertdialog')
    expect(dlg.getAttribute('aria-modal')).toBe('true')
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent).toBe(
      'Reopen?',
    )
    expect(
      document.getElementById(dlg.getAttribute('aria-describedby')!)?.textContent?.trim(),
    ).toBe('Are you sure?')
  })

  it('emits confirm on OK and cancel on Cancel', async () => {
    const w = await mountIt()
    await w.get('[data-test="confirm-ok"]').trigger('click')
    expect(w.emitted('confirm')).toHaveLength(1)
    await w.get('[data-test="confirm-cancel"]').trigger('click')
    expect(w.emitted('cancel')).toHaveLength(1)
  })

  it('emits cancel on backdrop click and Escape', async () => {
    const w = await mountIt()
    pressEscape(w.get('[data-test="confirm-ok"]').element)
    await settle()
    expect(w.emitted('cancel')).toHaveLength(1)
    await w.get('[data-test="confirm-overlay"]').trigger('click')
    expect(w.emitted('cancel')).toHaveLength(2)
    // a click inside the box is no answer
    await w.get('[data-test="confirm-dialog"]').trigger('click')
    expect(w.emitted('cancel')).toHaveLength(2)
  })

  it('keeps Tab between its two buttons', async () => {
    const w = await mountIt()
    const cancel = w.get('[data-test="confirm-cancel"]').element as HTMLElement
    const ok = w.get('[data-test="confirm-ok"]').element as HTMLElement
    ok.focus()
    pressTab(ok)
    expect(document.activeElement).toBe(cancel)
    pressTab(cancel, { shift: true })
    expect(document.activeElement).toBe(ok)
  })

  it('gives the focus back to what opened it', async () => {
    const opener = document.createElement('button')
    document.body.appendChild(opener)
    opener.focus()
    const w = await mountIt()
    expect(document.activeElement).not.toBe(opener)
    w.unmount()
    expect(document.activeElement).toBe(opener)
  })
})

describe('ConfirmDialog, danger', () => {
  it('puts the focus on OK for an ordinary question', async () => {
    const w = await mountIt()
    expect(document.activeElement).toBe(w.get('[data-test="confirm-ok"]').element)
    expect(w.get('[data-test="confirm-ok"]').classes()).not.toContain('base-btn--danger')
  })

  it('makes OK red and puts the focus on Cancel, so Enter does not do it', async () => {
    const w = await mountIt({
      title: 'Delete?',
      message: 'Gone for good.',
      confirmLabel: 'Delete',
      danger: true,
    })
    expect(document.activeElement).toBe(w.get('[data-test="confirm-cancel"]').element)
    expect(w.get('[data-test="confirm-ok"]').classes()).toContain('base-btn--danger')
  })
})
