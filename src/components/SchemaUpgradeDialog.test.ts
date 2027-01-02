import { describe, it, expect, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useSchemaUpgradeStore, type UpgradeHold } from '@/stores/schemaUpgrade'
import SchemaUpgradeDialog from './SchemaUpgradeDialog.vue'
import { cleanUpAfterEach, mountAttached, pressEscape, pressTab, settle } from './ui/dialogTesting'
import AppDialog from './ui/AppDialog.vue'

cleanUpAfterEach()

function setup(hold: UpgradeHold | null) {
  setActivePinia(createPinia())
  const store = useSchemaUpgradeStore()
  store.hold = hold
  const answer = vi.fn()
  store.answer = answer
  return { wrapper: mountAttached(SchemaUpgradeDialog), answer }
}

describe('SchemaUpgradeDialog', () => {
  it('is not there while nothing holds the launch', () => {
    const { wrapper } = setup(null)
    expect(wrapper.find('[data-test="upgrade-dialog"]').exists()).toBe(false)
  })

  it('counts the upload down, with nothing to click', () => {
    const { wrapper } = setup({ pending: 319, remaining: 120, uploading: true, error: null })

    expect(wrapper.get('[data-test="upgrade-dialog"]').text()).toContain(
      '319 changes made here have not reached the server yet',
    )
    expect(wrapper.get('[data-test="upgrade-progress"]').text()).toBe('Uploading… 120 changes left')
    expect(wrapper.find('button').exists()).toBe(false)
  })

  it('says why the upload stopped, and offers to try again or to keep the rest', async () => {
    const { wrapper, answer } = setup({
      pending: 319,
      remaining: 200,
      uploading: false,
      error: 'Failed to fetch',
    })

    expect(wrapper.get('[data-test="upgrade-error"]').text()).toBe(
      'The upload stopped: Failed to fetch',
    )
    expect(wrapper.text()).toContain('200 changes are still waiting.')
    expect(wrapper.text()).toContain('“Keep them here” rebuilds the database now')

    await wrapper.get('[data-test="upgrade-retry"]').trigger('click')
    await wrapper.get('[data-test="upgrade-keep"]').trigger('click')

    expect(answer.mock.calls).toEqual([['retry'], ['keep']])
  })
})

describe('SchemaUpgradeDialog, without a connection', () => {
  it('says that it needs one, and asks again on request', async () => {
    setActivePinia(createPinia())
    const store = useSchemaUpgradeStore()
    store.needsConnection = true
    const retry = vi.fn()
    store.retryConnection = retry
    const wrapper = mountAttached(SchemaUpgradeDialog)

    const dialog = wrapper.get('[data-test="upgrade-dialog"]')
    expect(dialog.text()).toContain('Connect to the internet once')
    expect(dialog.text()).toContain('Your unsent changes are kept.')
    await wrapper.get('[data-test="upgrade-connect"]').trigger('click')
    expect(retry).toHaveBeenCalledTimes(1)
  })
})

describe('SchemaUpgradeDialog, keyboard', () => {
  const failed = { pending: 319, remaining: 200, uploading: false, error: 'Failed to fetch' }

  it('is a dialog named by its title', async () => {
    setup({ pending: 3, remaining: 3, uploading: true, error: null })
    await settle()
    const dlg = document.querySelector('[role="dialog"]')!
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent).toBe(
      'Uploading your changes before the update',
    )
  })

  it('keeps Tab inside, in both directions', async () => {
    const { wrapper } = setup(failed)
    await settle()
    const first = wrapper.get('[data-test="upgrade-keep"]').element as HTMLElement
    const last = wrapper.get('[data-test="upgrade-retry"]').element as HTMLElement
    last.focus()
    pressTab(last)
    expect(document.activeElement).toBe(first)
    pressTab(first, { shift: true })
    expect(document.activeElement).toBe(last)
  })

  it('holds the focus in the box while there is nothing to click', async () => {
    setup({ pending: 3, remaining: 3, uploading: true, error: null })
    await settle()
    const box = document.querySelector('[data-test="upgrade-dialog"]')!
    expect(box.contains(document.activeElement)).toBe(true)
    pressTab(document.activeElement!)
    expect(box.contains(document.activeElement)).toBe(true)
  })

  it('cannot be dismissed: Escape and a click outside leave it up and answer nothing', async () => {
    const { wrapper, answer } = setup(failed)
    await settle()
    pressEscape(wrapper.get('[data-test="upgrade-retry"]').element)
    await settle()
    document
      .querySelector('[data-test="upgrade-overlay"]')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await settle()
    // both reached the dialog as a request to close, and it stayed: without
    // this the test would pass on a key or click that never arrived
    expect(wrapper.findComponent(AppDialog).emitted('close')).toHaveLength(2)
    expect(answer).not.toHaveBeenCalled()
    expect(document.querySelector('[data-test="upgrade-dialog"]')).not.toBeNull()
  })
})
