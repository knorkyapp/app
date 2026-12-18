// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

const world = vi.hoisted(() => ({
  tauri: false,
  waiting: 0,
  saving: false,
  handedOver: 0,
  listeners: new Map<string, (e: unknown) => void>(),
}))
vi.mock('./pendingBodies', () => ({
  flushAllNotes: () => Promise.resolve(),
  handOverOpenNotes: () => void world.handedOver++,
  waitingNoteCount: () => world.waiting,
  noteSaveRunning: () => world.saving,
}))
vi.mock('@/storage', () => ({ isTauri: () => world.tauri }))

import { useNoteUnloadGuard } from './quitSave'

function fire(): { preventDefault: ReturnType<typeof vi.fn>; returnValue?: unknown } {
  const event = { preventDefault: vi.fn(), returnValue: undefined as unknown }
  world.listeners.get('beforeunload')?.(event)
  return event
}

describe('closing the tab with notes not stored yet', () => {
  beforeEach(() => {
    world.tauri = false
    world.waiting = 0
    world.saving = false
    world.handedOver = 0
    world.listeners.clear()
    vi.stubGlobal('window', {
      addEventListener: (n: string, h: (e: unknown) => void) => world.listeners.set(n, h),
      removeEventListener: (n: string) => world.listeners.delete(n),
    })
  })

  it('hands the text over and asks "Leave site?" while a body waits', () => {
    const scope = effectScope()
    scope.run(() => useNoteUnloadGuard())
    world.waiting = 1
    const event = fire()
    expect(world.handedOver).toBe(1)
    expect(event.preventDefault).toHaveBeenCalled()
    expect(event.returnValue).toBe('')
    scope.stop()
    expect(world.listeners.size).toBe(0)
  })

  it('asks also while a save is running', () => {
    effectScope().run(() => useNoteUnloadGuard())
    world.saving = true
    expect(fire().preventDefault).toHaveBeenCalled()
  })

  it('does not ask when nothing is waiting', () => {
    effectScope().run(() => useNoteUnloadGuard())
    const event = fire()
    expect(event.preventDefault).not.toHaveBeenCalled()
  })

  it('never asks in the desktop app', () => {
    world.tauri = true
    effectScope().run(() => useNoteUnloadGuard())
    expect(world.listeners.has('beforeunload')).toBe(false)
  })
})
