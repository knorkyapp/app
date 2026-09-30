import { describe, it, expect, beforeEach, vi } from 'vitest'

vi.mock('@/storage', () => ({ isTauri: () => false }))

import { keymapPersistence, KEYMAP_STORE_KEY } from './persistence'

describe('keymapPersistence (web)', () => {
  beforeEach(() => localStorage.clear())

  it('returns null when nothing is stored', async () => {
    await expect(keymapPersistence.read()).resolves.toBeNull()
  })

  it('round-trips text through localStorage', async () => {
    await keymapPersistence.write('[]')
    await expect(keymapPersistence.read()).resolves.toBe('[]')
    expect(localStorage.getItem(KEYMAP_STORE_KEY)).toContain('[]')
  })

  it('has no file path off the desktop', async () => {
    await expect(keymapPersistence.filePath()).resolves.toBeNull()
  })

  it('returns a no-op unwatch off the desktop', async () => {
    const unwatch = await keymapPersistence.watch(() => {})
    expect(() => unwatch()).not.toThrow()
  })
})
