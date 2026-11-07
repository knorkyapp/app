import { describe, it, expect } from 'vitest'
import SyncFirstRunDialog from './SyncFirstRunDialog.vue'
import { cleanUpAfterEach, mountAttached, pressEscape, pressTab, settle } from './ui/dialogTesting'
import AppDialog from './ui/AppDialog.vue'

cleanUpAfterEach()

function mountDialog(switchedFrom: string | null = null) {
  return mountAttached(SyncFirstRunDialog, { props: { switchedFrom } })
}

describe('SyncFirstRunDialog', () => {
  it('offers all three choices when both sides have data', () => {
    const w = mountDialog()

    expect(w.find('[data-test="firstrun-upload"]').exists()).toBe(true)
    expect(w.find('[data-test="firstrun-discard"]').exists()).toBe(true)
    expect(w.find('[data-test="firstrun-cancel"]').exists()).toBe(true)
    expect(w.text()).toContain('Upload and merge')
    expect(w.text()).toContain('Keep the server’s copy — delete this device’s data')
    expect(w.text()).toContain('Cancel — stay signed in, don’t sync')
  })

  /** Merging is not free: the user must know duplicates can appear. */
  it('warns that merging can leave two of the same workspace', () => {
    const w = mountDialog()

    expect(w.get('[data-test="firstrun-upload"]').text()).toContain('two “Default” workspaces')
  })

  it('offers only discard and cancel after an account switch, naming the previous account', () => {
    const w = mountDialog('old@example.com')

    expect(w.find('[data-test="firstrun-upload"]').exists()).toBe(false)
    expect(w.find('[data-test="firstrun-discard"]').exists()).toBe(true)
    expect(w.find('[data-test="firstrun-cancel"]').exists()).toBe(true)
    expect(w.text()).toContain('old@example.com')
  })

  it('uploads in one click', async () => {
    const w = mountDialog()

    await w.get('[data-test="firstrun-upload"]').trigger('click')

    expect(w.emitted('choose')).toEqual([['upload']])
  })

  it('cancel chooses nothing', async () => {
    const w = mountDialog()

    await w.get('[data-test="firstrun-cancel"]').trigger('click')

    expect(w.emitted('choose')).toEqual([[null]])
  })

  /** Deleting a device's data is the one choice that cannot be taken back. */
  it('asks a second time before discarding', async () => {
    const w = mountDialog()

    await w.get('[data-test="firstrun-discard"]').trigger('click')

    expect(w.emitted('choose')).toBeUndefined()
    expect(w.text()).toContain('Delete this device’s data?')
    expect(w.find('[data-test="firstrun-upload"]').exists()).toBe(false)

    await w.get('[data-test="firstrun-confirm"]').trigger('click')

    expect(w.emitted('choose')).toEqual([['discard']])
  })

  it('backing out of the second question returns to the choices, discarding nothing', async () => {
    const w = mountDialog()
    await w.get('[data-test="firstrun-discard"]').trigger('click')

    await w.get('[data-test="firstrun-back"]').trigger('click')

    expect(w.emitted('choose')).toBeUndefined()
    expect(w.find('[data-test="firstrun-upload"]').exists()).toBe(true)
    expect(w.find('[data-test="firstrun-confirm"]').exists()).toBe(false)
  })

  it('asks the second time after an account switch too', async () => {
    const w = mountDialog('old@example.com')

    await w.get('[data-test="firstrun-discard"]').trigger('click')
    expect(w.emitted('choose')).toBeUndefined()
    await w.get('[data-test="firstrun-confirm"]').trigger('click')

    expect(w.emitted('choose')).toEqual([['discard']])
  })

  it('disables every choice while busy', () => {
    const w = mountAttached(SyncFirstRunDialog, { props: { switchedFrom: null, busy: true } })

    for (const id of ['firstrun-upload', 'firstrun-discard', 'firstrun-cancel']) {
      expect(w.get(`[data-test="${id}"]`).attributes('disabled')).toBeDefined()
    }
  })
})

describe('SyncFirstRunDialog, keyboard', () => {
  const box = () => document.querySelector('[data-test="firstrun-dialog"]')!

  it('is a dialog named by its title, with the cursor on the first answer', async () => {
    const w = mountDialog()
    await settle()
    const dlg = document.querySelector('[role="dialog"]')!
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent).toBe(
      'This device and your account both have data',
    )
    expect(document.activeElement).toBe(w.get('[data-test="firstrun-upload"]').element)
  })

  it('is still named after the second question replaces the first', async () => {
    const w = mountDialog()
    await w.get('[data-test="firstrun-discard"]').trigger('click')
    await settle()
    const dlg = document.querySelector('[role="dialog"]')!
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent).toBe(
      'Delete this device’s data?',
    )
    expect(box().contains(document.activeElement)).toBe(true)
  })

  it('keeps Tab inside, in both directions', async () => {
    const w = mountDialog()
    await settle()
    const first = w.get('[data-test="firstrun-upload"]').element as HTMLElement
    const last = w.get('[data-test="firstrun-cancel"]').element as HTMLElement
    last.focus()
    pressTab(last)
    expect(document.activeElement).toBe(first)
    pressTab(first, { shift: true })
    expect(document.activeElement).toBe(last)
  })

  it('has to be answered: Escape and a click outside choose nothing', async () => {
    const w = mountDialog()
    await settle()
    pressEscape(w.get('[data-test="firstrun-upload"]').element)
    await settle()
    document
      .querySelector('.app-dialog-overlay')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await settle()
    // both reached the dialog as a request to close, and it stayed: without
    // this the test would pass on a key or click that never arrived
    expect(w.findComponent(AppDialog).emitted('close')).toHaveLength(2)
    expect(w.emitted('choose')).toBeUndefined()
    expect(w.find('[data-test="firstrun-dialog"]').exists()).toBe(true)
  })
})
