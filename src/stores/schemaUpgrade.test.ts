// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useSchemaUpgradeStore, type UpgradeHold } from './schemaUpgrade'

type Upload = (onProgress: (n: number) => void) => Promise<void>

function fresh() {
  setActivePinia(createPinia())
  return useSchemaUpgradeStore()
}

describe('the schema upgrade store', () => {
  it('shows the upload as it goes, and is done once it got through', async () => {
    const store = fresh()
    const seen: UpgradeHold[] = []

    await store.uploadBeforeRebuild(3, async (onProgress) => {
      seen.push({ ...store.hold! })
      onProgress(1)
      seen.push({ ...store.hold! })
      onProgress(0)
    })

    expect(seen).toEqual([
      { pending: 3, remaining: 3, uploading: true, error: null },
      { pending: 3, remaining: 1, uploading: true, error: null },
    ])
    expect(store.hold).toBeNull()
  })

  it('a failed upload waits for an answer: "try again" runs it once more', async () => {
    const store = fresh()
    const upload = vi
      .fn<Upload>()
      .mockRejectedValueOnce(new Error('Failed to fetch'))
      .mockResolvedValueOnce(undefined)

    const done = store.uploadBeforeRebuild(2, upload)
    await vi.waitFor(() => expect(store.hold?.error).toBe('Failed to fetch'))
    expect(store.hold).toMatchObject({ pending: 2, remaining: 2, uploading: false })
    store.answer('retry')
    await done

    expect(upload).toHaveBeenCalledTimes(2)
    expect(store.hold).toBeNull()
  })

  it('"keep them here" ends the hold without another upload', async () => {
    const store = fresh()
    const upload = vi.fn<Upload>().mockRejectedValue(new Error('426'))

    const done = store.uploadBeforeRebuild(5, upload)
    await vi.waitFor(() => expect(store.hold?.uploading).toBe(false))
    store.answer('keep')
    await done

    expect(upload).toHaveBeenCalledTimes(1)
    expect(store.hold).toBeNull()
  })

  it('an answer with no question open is ignored', () => {
    const store = fresh()
    expect(() => store.answer('retry')).not.toThrow()
    expect(store.hold).toBeNull()
  })
})
