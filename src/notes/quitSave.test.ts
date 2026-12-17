// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

const world = vi.hoisted(() => ({
  flush: (): Promise<void> => Promise.resolve(),
  order: [] as string[],
  handlers: new Map<string, () => void>(),
}))
vi.mock('./pendingBodies', () => ({ flushAllNotes: () => world.flush() }))
vi.mock('@/storage', () => ({ isTauri: () => true }))
vi.mock('@tauri-apps/api/core', () => ({
  invoke: async (cmd: string) => void world.order.push(cmd),
}))
vi.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, handler: () => void) => {
    world.handlers.set(name, handler)
    return () => world.handlers.delete(name)
  },
}))

import {
  APP_QUIT_REQUESTED,
  NOTE_QUIT_WAIT_MS,
  saveNotesInTime,
  useSaveNotesOnQuit,
} from './quitSave'

describe('saving the notes before the app quits', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    world.order.length = 0
    world.handlers.clear()
  })
  afterEach(() => vi.useRealTimers())

  it('waits for the saves', async () => {
    let done = () => {}
    world.flush = () => new Promise<void>((resolve) => (done = resolve))
    let quit = false
    void saveNotesInTime().then(() => (quit = true))
    await vi.advanceTimersByTimeAsync(NOTE_QUIT_WAIT_MS - 1)
    expect(quit).toBe(false)
    done()
    await vi.advanceTimersByTimeAsync(0)
    expect(quit).toBe(true)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('a save that hangs does not keep the app from quitting after 3 s', async () => {
    world.flush = () => new Promise<void>(() => {})
    let quit = false
    void saveNotesInTime().then(() => (quit = true))
    await vi.advanceTimersByTimeAsync(NOTE_QUIT_WAIT_MS - 1)
    expect(quit).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(quit).toBe(true)
  })

  it('answers the desktop’s quit request once the notes are saved', async () => {
    let done = () => {}
    world.flush = () => {
      world.order.push('flush')
      return new Promise<void>((resolve) => (done = resolve))
    }
    const scope = effectScope()
    scope.run(() => useSaveNotesOnQuit())
    await vi.waitFor(() => expect(world.handlers.has(APP_QUIT_REQUESTED)).toBe(true))
    world.handlers.get(APP_QUIT_REQUESTED)!()
    await vi.advanceTimersByTimeAsync(0)
    expect(world.order).toEqual(['flush'])
    done()
    await vi.advanceTimersByTimeAsync(0)
    expect(world.order).toEqual(['flush', 'notes_saved_for_quit'])
    scope.stop()
    expect(world.handlers.size).toBe(0)
  })
})
