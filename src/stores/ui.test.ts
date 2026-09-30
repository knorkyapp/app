import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { STATUS_FLASH_MS, useUiStore } from './ui'

describe('ui store', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('starts with every surface closed', () => {
    const ui = useUiStore()
    expect(ui.searchOpen).toBe(false)
    expect(ui.addTaskOpen).toBe(false)
    expect(ui.pendingChord).toBeNull()
  })

  it('opens and closes the search palette', () => {
    const ui = useUiStore()
    ui.openSearch()
    expect(ui.searchOpen).toBe(true)
    ui.closeSearch()
    expect(ui.searchOpen).toBe(false)
  })

  it('opens and closes the add-task modal', () => {
    const ui = useUiStore()
    ui.openAddTask()
    expect(ui.addTaskOpen).toBe(true)
    ui.closeAddTask()
    expect(ui.addTaskOpen).toBe(false)
  })

  describe('status flash', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    it('starts empty', () => {
      expect(useUiStore().statusFlash).toBeNull()
    })

    it('shows a message and clears it after the flash window', () => {
      const ui = useUiStore()
      ui.flashStatus('Backup saved')
      expect(ui.statusFlash).toEqual({ message: 'Backup saved', tone: 'info' })

      vi.advanceTimersByTime(STATUS_FLASH_MS - 1)
      expect(ui.statusFlash).not.toBeNull()

      vi.advanceTimersByTime(1)
      expect(ui.statusFlash).toBeNull()
    })

    it('carries a tone so a failure can read differently', () => {
      const ui = useUiStore()
      ui.flashStatus('Backup failed', 'error')
      expect(ui.statusFlash?.tone).toBe('error')
    })

    it('replaces an earlier flash and restarts its clock', () => {
      const ui = useUiStore()
      ui.flashStatus('first')
      vi.advanceTimersByTime(STATUS_FLASH_MS - 100)

      ui.flashStatus('second')
      expect(ui.statusFlash?.message).toBe('second')

      // the first flash's timer must not cut the second one short
      vi.advanceTimersByTime(100)
      expect(ui.statusFlash?.message).toBe('second')

      vi.advanceTimersByTime(STATUS_FLASH_MS)
      expect(ui.statusFlash).toBeNull()
    })

    it('can be cleared early, and then stays cleared', () => {
      const ui = useUiStore()
      ui.flashStatus('Backup saved')
      ui.clearStatusFlash()
      expect(ui.statusFlash).toBeNull()

      vi.advanceTimersByTime(STATUS_FLASH_MS * 2)
      expect(ui.statusFlash).toBeNull()
    })
  })

  it('tracks a pending chord prefix', () => {
    const ui = useUiStore()
    ui.setPendingChord('Ctrl+K')
    expect(ui.pendingChord).toBe('Ctrl+K')
    ui.setPendingChord(null)
    expect(ui.pendingChord).toBeNull()
  })
})
