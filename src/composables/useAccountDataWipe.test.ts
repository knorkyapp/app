// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository } from '@/storage'
import { useSyncStore } from '@/stores/sync'
import type { SyncStatusView } from '@/sync/status'

const backend = { deleteAccountData: vi.fn() }
vi.mock('@/platform', () => ({ getSyncBackend: async () => backend }))

import { deleteAccountData, WaitingChangesError } from './useAccountDataWipe'

function setPending(pending: number) {
  useSyncStore().status = { pending } as SyncStatusView
}

describe('deleteAccountData', () => {
  let rebuild: ReturnType<typeof vi.fn>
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
