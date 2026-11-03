import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { flushPromises, enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useAccountStore } from '@/stores/account'
import { WaitingChangesError } from '@/composables/useAccountDataWipe'
import Danger from './danger.vue'
import { mountAttached } from '@/components/ui/dialogTesting'

const wipeAccount = vi.hoisted(() => ({ run: vi.fn() }))
vi.mock('@/composables/useAccountDataWipe', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/composables/useAccountDataWipe')>()),
  deleteAccountData: () => wipeAccount.run(),
}))

function mountDanger() {
  const pinia = createPinia()
  setActivePinia(pinia)
  return mountAttached(Danger, { global: { plugins: [pinia] } })
}

// A dialog left mounted would still answer Escape and hold the focus.
enableAutoUnmount(afterEach)

describe('Settings › Danger Zone', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })
  afterEach(() => __setRepository(null))

  it('only wipes after the confirmation word is typed', async () => {
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })

    const reload = vi.fn()
    Object.defineProperty(window, 'location', { configurable: true, value: { reload } })

    const wrapper = mountDanger()
    await flushPromises()

    await wrapper.find('[data-test="drop-data"]').trigger('click')

    // confirm button is disabled until the exact word is typed
    const confirmBtn = wrapper.find('[data-test="drop-confirm"]')
    expect(confirmBtn.attributes('disabled')).toBeDefined()
    await confirmBtn.trigger('click')
    await flushPromises()
    expect(await repo.listAllClients()).toHaveLength(1) // nothing wiped yet
    expect(reload).not.toHaveBeenCalled()

    await wrapper.find('[data-test="drop-confirm-input"]').setValue('DELETE')
    await wrapper.find('[data-test="drop-confirm"]').trigger('click')
    await flushPromises()

    expect(await repo.listAllClients()).toHaveLength(0)
    expect(reload).toHaveBeenCalled()
  })

  it('shows the signed-in message and does not reload when sync refuses the wipe', async () => {
    const repo = createMemoryAdapter()
    repo.wipeAllData = vi
      .fn()
      .mockRejectedValue(
        new Error(
          'SYNC_ACTIVE: sign out before deleting all data — while signed in, this would delete it on every device',
        ),
      )
    __setRepository(repo)

    const reload = vi.fn()
    Object.defineProperty(window, 'location', { configurable: true, value: { reload } })

    const wrapper = mountDanger()
    await flushPromises()

    await wrapper.find('[data-test="drop-data"]').trigger('click')
    await wrapper.find('[data-test="drop-confirm-input"]').setValue('DELETE')
    await wrapper.find('[data-test="drop-confirm"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="drop-error"]').text()).toBe(
      'You are signed in, so deleting everything here would delete it on every device. Sign out first, then delete.',
    )
    expect(reload).not.toHaveBeenCalled()
    expect(repo.wipeAllData).toHaveBeenCalledOnce()
  })

  it('cancel hides the confirmation without wiping', async () => {
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })

    const wrapper = mountDanger()
    await flushPromises()

    await wrapper.find('[data-test="drop-data"]').trigger('click')
    await wrapper.find('[data-test="drop-cancel"]').trigger('click')

    expect(wrapper.find('[data-test="drop-confirm"]').exists()).toBe(false)
    expect(await repo.listAllClients()).toHaveLength(1)
  })

  it('rebuild database (dev tool) clears data after confirm and reloads', async () => {
    __setRepository(createMemoryAdapter())
    const repo = await getRepository()
    await repo.createClient({ name: 'Acme', color: '#ff0000', workspaceId: 'w1' })

    const reload = vi.fn()
    Object.defineProperty(window, 'location', { configurable: true, value: { reload } })

    const wrapper = mountDanger()
    await flushPromises()

    // dev-only button is present under vitest (import.meta.env.DEV is true)
    await wrapper.find('[data-test="rebuild-db"]').trigger('click')
    await wrapper.find('[data-test="rebuild-confirm"]').trigger('click')
    await flushPromises()

    expect(await repo.listAllClients()).toHaveLength(0)
    expect(reload).toHaveBeenCalled()
  })

  /**
   * While sync is on, changes still waiting to upload refuse the rebuild —
   * the same rule, and the same choice, as signing out.
   */
  it('rebuild offers upload-first or force when changes are waiting', async () => {
    const repo = createMemoryAdapter()
    const rebuild = vi.fn().mockRejectedValueOnce('PENDING:2').mockResolvedValueOnce(undefined)
    repo.rebuildDatabase = rebuild
    __setRepository(repo)

    const reload = vi.fn()
    Object.defineProperty(window, 'location', { configurable: true, value: { reload } })

    const wrapper = mountDanger()
    await flushPromises()

    await wrapper.find('[data-test="rebuild-db"]').trigger('click')
    await wrapper.find('[data-test="rebuild-confirm"]').trigger('click')
    await flushPromises()

    expect(reload).not.toHaveBeenCalled()
    expect(wrapper.find('[data-test="pending-dialog"]').exists()).toBe(true)
    expect(wrapper.find('[data-test="pending-force"]').text()).toBe('Rebuild anyway')
    expect(wrapper.find('[data-test="pending-upload-first"]').exists()).toBe(true)

    await wrapper.find('[data-test="pending-force"]').trigger('click')
    await flushPromises()

    expect(rebuild.mock.calls).toEqual([[false], [true]])
    expect(reload).toHaveBeenCalled()
  })

  it('rebuild can be abandoned at the pending question', async () => {
    const repo = createMemoryAdapter()
    const rebuild = vi.fn().mockRejectedValue('PENDING:2')
    repo.rebuildDatabase = rebuild
    __setRepository(repo)

    const reload = vi.fn()
    Object.defineProperty(window, 'location', { configurable: true, value: { reload } })

    const wrapper = mountDanger()
    await flushPromises()
    await wrapper.find('[data-test="rebuild-db"]').trigger('click')
    await wrapper.find('[data-test="rebuild-confirm"]').trigger('click')
    await flushPromises()

    await wrapper.find('[data-test="pending-cancel"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="pending-dialog"]').exists()).toBe(false)
    expect(rebuild).toHaveBeenCalledOnce()
    expect(reload).not.toHaveBeenCalled()
    // The rebuild button works again.
    expect(wrapper.find('[data-test="rebuild-confirm"]').attributes('disabled')).toBeUndefined()
  })

  /** The tables were rebuilt; only the server state is left, and the status
   *  bar offers the resync after the reload. */
  it('reloads after a rebuild that needs a resync', async () => {
    const repo = createMemoryAdapter()
    repo.rebuildDatabase = vi
      .fn()
      .mockRejectedValue("RESYNC_NEEDED: the rebuilt database could not forget the server's state")
    __setRepository(repo)

    const reload = vi.fn()
    Object.defineProperty(window, 'location', { configurable: true, value: { reload } })

    const wrapper = mountDanger()
    await flushPromises()
    await wrapper.find('[data-test="rebuild-db"]').trigger('click')
    await wrapper.find('[data-test="rebuild-confirm"]').trigger('click')
    await flushPromises()

    expect(reload).toHaveBeenCalled()
  })

  it('shows any other rebuild error and stays put', async () => {
    const repo = createMemoryAdapter()
    repo.rebuildDatabase = vi.fn().mockRejectedValue(new Error('disk full'))
    __setRepository(repo)

    const reload = vi.fn()
    Object.defineProperty(window, 'location', { configurable: true, value: { reload } })

    const wrapper = mountDanger()
    await flushPromises()
    await wrapper.find('[data-test="rebuild-db"]').trigger('click')
    await wrapper.find('[data-test="rebuild-confirm"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-test="rebuild-error"]').text()).toBe('disk full')
    expect(reload).not.toHaveBeenCalled()
  })

  describe('signed in', () => {
    function signedIn() {
      const wrapper = mountDanger()
      useAccountStore().account = {
        endpoint: 'https://api.example.test',
        subject: 'sub-1',
        email: 'ada@example.com',
        name: null,
      }
      return wrapper
    }
    async function confirm(wrapper: ReturnType<typeof mountDanger>) {
      await flushPromises()
      await wrapper.find('[data-test="drop-data"]').trigger('click')
      await wrapper.find('[data-test="drop-confirm-input"]').setValue('DELETE')
      await wrapper.find('[data-test="drop-confirm"]').trigger('click')
      await flushPromises()
    }

    it("offers to delete the account's data, on every device, and does it", async () => {
      __setRepository(createMemoryAdapter())
      const reload = vi.fn()
      Object.defineProperty(window, 'location', { configurable: true, value: { reload } })
      wipeAccount.run = vi.fn().mockResolvedValue(undefined)

      const wrapper = signedIn()
      await flushPromises()
      expect(wrapper.text()).toContain('Delete all data in your account')
      expect(wrapper.text()).toContain('on all your devices')

      await confirm(wrapper)
      expect(wipeAccount.run).toHaveBeenCalled()
      expect(reload).toHaveBeenCalled()
    })

    it('says to wait while changes are still uploading, and does not reload', async () => {
      __setRepository(createMemoryAdapter())
      const reload = vi.fn()
      Object.defineProperty(window, 'location', { configurable: true, value: { reload } })
      wipeAccount.run = vi.fn().mockRejectedValue(new WaitingChangesError(2))

      const wrapper = signedIn()
      await confirm(wrapper)
      expect(wrapper.find('[data-test="drop-error"]').text()).toContain('2 changes')
      expect(reload).not.toHaveBeenCalled()
    })

    it('says nothing was deleted when the server fails', async () => {
      __setRepository(createMemoryAdapter())
      Object.defineProperty(window, 'location', { configurable: true, value: { reload: vi.fn() } })
      wipeAccount.run = vi.fn().mockRejectedValue(new Error('offline'))

      const wrapper = signedIn()
      await confirm(wrapper)
      expect(wrapper.find('[data-test="drop-error"]').text()).toContain('Nothing was deleted')
    })
  })
})
