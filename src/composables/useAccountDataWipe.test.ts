// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import { useSyncStore } from '@/stores/sync'
import type { SyncStatusView } from '@/sync/status'

const backend = { deleteAccountData: vi.fn(), deleteAccount: vi.fn() }
vi.mock('@/platform', () => ({ getSyncBackend: async () => backend }))

import { deleteAccount, deleteAccountData, WaitingChangesError } from './useAccountDataWipe'
import { useAccountStore } from '@/stores/account'

function setPending(pending: number) {
  useSyncStore().status = { pending } as SyncStatusView
}

describe('deleteAccountData', () => {
  let rebuild: Mock<(force?: boolean) => Promise<void>>
  const order: string[] = []

  beforeEach(() => {
    setActivePinia(createPinia())
    order.length = 0
    backend.deleteAccountData = vi.fn(async () => {
      order.push('server')
      return 12
    })
    const repo = createMemoryAdapter()
    rebuild = vi.fn(async () => {
      order.push('rebuild')
    })
    repo.rebuildDatabase = rebuild
    __setRepository(repo)
  })
  afterEach(() => __setRepository(null))

  it("deletes on the server, then rebuilds this device's copy, forced", async () => {
    setPending(0)
    await deleteAccountData()
    expect(order).toEqual(['server', 'rebuild'])
    expect(rebuild).toHaveBeenCalledWith(true)
  })

  it('refuses while changes from this device still wait to upload, touching nothing', async () => {
    setPending(3)
    const err = await deleteAccountData().catch((e) => e)
    expect(err).toBeInstanceOf(WaitingChangesError)
    expect((err as WaitingChangesError).pending).toBe(3)
    expect(order).toEqual([])
  })

  it('leaves this device alone when the server fails: nothing was deleted', async () => {
    setPending(0)
    backend.deleteAccountData = vi.fn().mockRejectedValue(new Error('offline'))
    await expect(deleteAccountData()).rejects.toThrow('offline')
    expect(rebuild).not.toHaveBeenCalled()
  })

  it('does not report a failed delete when only the rebuild fails afterwards', async () => {
    setPending(0)
    rebuild.mockRejectedValue(new Error('locked'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(deleteAccountData()).resolves.toBeUndefined()
    expect(backend.deleteAccountData).toHaveBeenCalled()
  })
})

describe('deleteAccount', () => {
  const order: string[] = []
  let wipe: Mock<() => Promise<void>>

  beforeEach(() => {
    setActivePinia(createPinia())
    order.length = 0
    backend.deleteAccount = vi.fn(async () => {
      order.push('server')
      return 7
    })
    vi.spyOn(useAccountStore(), 'signOut').mockImplementation(async (force) => {
      order.push(`sign-out:${force}`)
    })
    const repo = createMemoryAdapter()
    wipe = vi.fn(async () => {
      order.push('wipe')
    })
    repo.wipeAllData = wipe
    __setRepository(repo)
  })
  afterEach(() => {
    __setRepository(null)
    vi.restoreAllMocks()
  })

  it('deletes on the server, then signs out (forced) and clears this device', async () => {
    setPending(0)
    await deleteAccount()
    expect(order).toEqual(['server', 'sign-out:true', 'wipe'])
  })

  it('refuses while changes still wait to upload, touching nothing', async () => {
    setPending(1)
    await expect(deleteAccount()).rejects.toBeInstanceOf(WaitingChangesError)
    expect(order).toEqual([])
  })

  it('stays signed in with its data when the server fails', async () => {
    setPending(0)
    backend.deleteAccount = vi.fn().mockRejectedValue(new Error('offline'))
    await expect(deleteAccount()).rejects.toThrow('offline')
    expect(order).toEqual([])
  })

  it('does not report a failure when only clearing this device fails afterwards', async () => {
    setPending(0)
    wipe.mockRejectedValue(new Error('locked'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(deleteAccount()).resolves.toBeUndefined()
    expect(order).toEqual(['server', 'sign-out:true'])
  })
})
