import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import SyncFirstRunDialog from './SyncFirstRunDialog.vue'

function mountDialog(switchedFrom: string | null = null) {
  return mount(SyncFirstRunDialog, { props: { switchedFrom } })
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
    const w = mount(SyncFirstRunDialog, { props: { switchedFrom: null, busy: true } })

    for (const id of ['firstrun-upload', 'firstrun-discard', 'firstrun-cancel']) {
      expect(w.get(`[data-test="${id}"]`).attributes('disabled')).toBeDefined()
    }
  })
})
