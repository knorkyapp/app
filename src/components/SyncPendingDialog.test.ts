import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSyncStore, type SyncStatusView } from '@/stores/sync'
import SyncPendingDialog from './SyncPendingDialog.vue'
import { mountAttached, pressEscape, pressTab, settle } from './ui/dialogTesting'

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)
afterEach(() => {
  document.body.innerHTML = ''
})

const ONLINE: SyncStatusView = {
  state: 'online',
  uploading: true,
  downloading: false,
  lastSyncedAt: null,
  pending: 3,
  rejections: 0,
  message: null,
}

function mountDialog(action: 'signOut' | 'resync' | 'rebuild' = 'signOut', pending = 3) {
  return mountAttached(SyncPendingDialog, { props: { action, pending } })
}

describe('SyncPendingDialog', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useSyncStore().status = { ...ONLINE }
  })

  it('says how many changes are waiting and that forcing keeps them', () => {
    const w = mountDialog()

    expect(w.text()).toContain('3 changes on this device have not reached the server yet.')
    expect(w.text()).toContain('in the list of changes that were not saved')
    expect(w.get('[data-test="pending-force"]').text()).toBe('Sign out anyway')
    expect(w.get('[data-test="pending-upload-first"]').text()).toBe('Upload first')
  })

  it('names the action it guards', () => {
    expect(mountDialog('resync').get('[data-test="pending-force"]').text()).toBe(
      'Resync from the server anyway',
    )
    expect(mountDialog('rebuild').get('[data-test="pending-force"]').text()).toBe('Rebuild anyway')
  })

  it('forcing emits force', async () => {
    const w = mountDialog()

    await w.get('[data-test="pending-force"]').trigger('click')

    expect(w.emitted('force')).toHaveLength(1)
    expect(w.emitted('proceed')).toBeUndefined()
  })

  it('cancel emits cancel', async () => {
    const w = mountDialog()

    await w.get('[data-test="pending-cancel"]').trigger('click')

    expect(w.emitted('cancel')).toHaveLength(1)
  })

  /**
   * *Upload first* keeps the dialog open and counts down the live queue;
   * the action itself stays off until nothing is waiting.
   */
  it('upload first counts down, and allows the action only at zero', async () => {
    const w = mountDialog()
    const sync = useSyncStore()

    await w.get('[data-test="pending-upload-first"]').trigger('click')

    const proceed = w.get('[data-test="pending-proceed"]')
    expect(proceed.text()).toBe('Sign out')
    expect(proceed.attributes('disabled')).toBeDefined()
    expect(w.get('[data-test="pending-progress"]').text()).toBe('Uploading… 3 changes left')

    sync.status = { ...ONLINE, pending: 1 }
    await w.vm.$nextTick()
    expect(w.get('[data-test="pending-progress"]').text()).toBe('Uploading… 1 change left')
    expect(w.get('[data-test="pending-proceed"]').attributes('disabled')).toBeDefined()

    sync.status = { ...ONLINE, uploading: false, pending: 0 }
    await w.vm.$nextTick()
    expect(w.get('[data-test="pending-progress"]').text()).toBe('All changes are uploaded.')
    expect(w.get('[data-test="pending-proceed"]').attributes('disabled')).toBeUndefined()

    await w.get('[data-test="pending-proceed"]').trigger('click')
    expect(w.emitted('proceed')).toHaveLength(1)
  })

  it.each(['offline', 'stuck', 'paused', 'signin', 'off'] as const)(
    'says it is waiting, not uploading, while %s',
    async (state) => {
      const w = mountDialog()
      useSyncStore().status = { ...ONLINE, state, uploading: false }

      await w.get('[data-test="pending-upload-first"]').trigger('click')

      const progress = w.get('[data-test="pending-progress"]').text()
      expect(progress).toBe(
        'Not uploading right now — it continues once sync reaches the server again.',
      )
    },
  )

  it('counts down while connecting', async () => {
    const w = mountDialog()
    useSyncStore().status = { ...ONLINE, state: 'connecting', uploading: false }

    await w.get('[data-test="pending-upload-first"]').trigger('click')

    expect(w.get('[data-test="pending-progress"]').text()).toBe('Uploading… 3 changes left')
  })

  it('still offers forcing while waiting', async () => {
    const w = mountDialog()

    await w.get('[data-test="pending-upload-first"]').trigger('click')
    await w.get('[data-test="pending-force"]').trigger('click')

    expect(w.emitted('force')).toHaveLength(1)
  })
})

describe('SyncPendingDialog, keyboard', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    useSyncStore().status = { ...ONLINE }
  })

  async function openFrom(opener: HTMLElement) {
    document.body.appendChild(opener)
    opener.focus()
    const w = mountDialog()
    await settle()
    return w
  }

  it('is a dialog named by its title', async () => {
    await openFrom(document.createElement('button'))
    const dlg = document.querySelector('[role="dialog"]')!
    expect(document.getElementById(dlg.getAttribute('aria-labelledby')!)?.textContent).toBe(
      'Changes not uploaded yet',
    )
  })

  it('keeps Tab inside, in both directions', async () => {
    const w = await openFrom(document.createElement('button'))
    const first = w.get('[data-test="pending-cancel"]').element as HTMLElement
    const last = w.get('[data-test="pending-upload-first"]').element as HTMLElement
    last.focus()
    pressTab(last)
    expect(document.activeElement).toBe(first)
    pressTab(first, { shift: true })
    expect(document.activeElement).toBe(last)
  })

  it('cancels on Escape and gives the focus back to what opened it', async () => {
    const opener = document.createElement('button')
    const w = await openFrom(opener)
    pressEscape(w.get('[data-test="pending-force"]').element)
    await settle()
    expect(w.emitted('cancel')).toHaveLength(1)
    expect(w.emitted('force')).toBeUndefined()
    w.unmount()
    expect(document.activeElement).toBe(opener)
  })

  it('does not cancel on a click on the backdrop, as before', async () => {
    const w = await openFrom(document.createElement('button'))
    document
      .querySelector('[data-test="pending-overlay"]')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await settle()
    expect(w.emitted('cancel')).toBeUndefined()
  })
})
