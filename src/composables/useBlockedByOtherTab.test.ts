import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref, type Ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { DATABASE_FILE_LOCK } from '@/sync/web/databaseFile'
import { BLOCKED_AFTER_MS, useBlockedByOtherTab } from './useBlockedByOtherTab'

describe('useBlockedByOtherTab', () => {
  let pending: Array<{ name: string }>
  let blocked: Ref<boolean>

  function start() {
    blocked = ref(false)
    return mount(
      defineComponent({
        setup() {
          blocked = useBlockedByOtherTab()
          return () => null
        },
      }),
    )
  }

  async function wait(ms: number) {
    await vi.advanceTimersByTimeAsync(ms)
    await flushPromises()
  }

  beforeEach(() => {
    vi.useFakeTimers()
    pending = []
    vi.stubGlobal('navigator', {
      ...navigator,
      locks: { query: async () => ({ pending, held: [] }) },
    })
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
  })

  it('says so only after a long wait for the database file', async () => {
    const w = start()
    pending = [{ name: DATABASE_FILE_LOCK }]
    await wait(BLOCKED_AFTER_MS)
    expect(blocked.value).toBe(false)
    await wait(4_000)
    expect(blocked.value).toBe(true)
    w.unmount()
  })

  it('stops saying so when the file is free, and a short wait never counts', async () => {
    const w = start()
    pending = [{ name: DATABASE_FILE_LOCK }]
    await wait(BLOCKED_AFTER_MS + 4_000)
    expect(blocked.value).toBe(true)
    pending = []
    await wait(2_000)
    expect(blocked.value).toBe(false)

    pending = [{ name: DATABASE_FILE_LOCK }]
    await wait(2_000)
    pending = []
    await wait(2_000)
    pending = [{ name: DATABASE_FILE_LOCK }]
    await wait(2_000)
    expect(blocked.value).toBe(false)
    w.unmount()
  })

  it('ignores other locks', async () => {
    const w = start()
    pending = [{ name: 'something-else' }]
    await wait(BLOCKED_AFTER_MS + 4_000)
    expect(blocked.value).toBe(false)
    w.unmount()
  })

  it('never says so on the desktop', async () => {
    ;(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
    const w = start()
    pending = [{ name: DATABASE_FILE_LOCK }]
    await wait(BLOCKED_AFTER_MS + 4_000)
    expect(blocked.value).toBe(false)
    w.unmount()
  })
})
