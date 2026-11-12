// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'
import { toAccelerator, syncGlobalShortcuts, type GlobalShortcutApi } from './globalShortcuts'
import { resolveKeymap } from './resolve'
import type { KeymapRecord } from './schema'

function fakeApi(failOn: string[] = []) {
  const registered: string[] = []
  const api: GlobalShortcutApi = {
    register: vi.fn(async (accel: string) => {
      if (failOn.includes(accel)) throw new Error('already registered')
      registered.push(accel)
    }),
    unregisterAll: vi.fn(async () => {
      registered.length = 0
    }),
  }
  return { api, registered }
}

const bindingsFor = (records: KeymapRecord[]) => resolveKeymap(records, []).bindings

describe('toAccelerator', () => {
  it('translates mod to CommandOrControl', () => {
    expect(toAccelerator('mod-shift-t')).toBe('CommandOrControl+Shift+T')
  })

  it('translates the other modifiers', () => {
    expect(toAccelerator('ctrl-alt-delete')).toBe('Control+Alt+Delete')
    expect(toAccelerator('cmd-1')).toBe('Command+1')
  })

  it('pascal-cases named keys', () => {
    expect(toAccelerator('mod-pageup')).toBe('CommandOrControl+PageUp')
    expect(toAccelerator('mod-comma')).toBe('CommandOrControl+Comma')
  })

  it('refuses a chord', () => {
    expect(() => toAccelerator('ctrl-k ctrl-s')).toThrow(/chord/i)
  })
})

describe('syncGlobalShortcuts', () => {
  it('registers only global bindings', async () => {
    const { api, registered } = fakeApi()
    await syncGlobalShortcuts(
      bindingsFor([
        { keys: 'mod-shift-t', command: 'timer.toggle', global: true },
        { keys: 'mod-k', command: 'search.open' },
      ]),
      () => {},
      api,
    )
    expect(registered).toEqual(['CommandOrControl+Shift+T'])
  })

  it('clears previous registrations first', async () => {
    const { api } = fakeApi()
    await syncGlobalShortcuts([], () => {}, api)
    expect(api.unregisterAll).toHaveBeenCalledOnce()
  })

  it('runs the command when the OS fires the shortcut', async () => {
    const ran: string[] = []
    const register = vi.fn(async (_a: string, handler: () => void) => handler())
    await syncGlobalShortcuts(
      bindingsFor([{ keys: 'mod-shift-t', command: 'timer.toggle', global: true }]),
      (id) => ran.push(id),
      { register, unregisterAll: vi.fn(async () => {}) },
    )
    expect(ran).toEqual(['timer.toggle'])
  })

  it('reports a refused registration instead of throwing', async () => {
    const { api } = fakeApi(['CommandOrControl+Shift+T'])
    const errors = await syncGlobalShortcuts(
      bindingsFor([{ keys: 'mod-shift-t', command: 'timer.toggle', global: true }]),
      () => {},
      api,
    )
    expect(errors).toEqual([{ keys: 'mod-shift-t', message: 'already registered' }])
  })

  it('carries the reason when the plugin rejects with a plain string, not an Error', async () => {
    // the real Tauri plugin rejects with a string thrown from Rust, not an Error —
    // (e as Error).message would silently yield "undefined" for these
    const api: GlobalShortcutApi = {
      register: vi.fn(async () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- simulating the Rust side
        throw 'already registered by another app'
      }),
      unregisterAll: vi.fn(async () => {}),
    }
    const errors = await syncGlobalShortcuts(
      bindingsFor([{ keys: 'mod-shift-t', command: 'timer.toggle', global: true }]),
      () => {},
      api,
    )
    expect(errors).toEqual([{ keys: 'mod-shift-t', message: 'already registered by another app' }])
  })

  it('keeps registering later bindings after one registration fails', async () => {
    const { api, registered } = fakeApi(['CommandOrControl+Shift+T'])
    const errors = await syncGlobalShortcuts(
      bindingsFor([
        { keys: 'mod-shift-t', command: 'timer.toggle', global: true },
        { keys: 'mod-shift-p', command: 'timer.stopAll', global: true },
      ]),
      () => {},
      api,
    )
    expect(errors).toEqual([{ keys: 'mod-shift-t', message: 'already registered' }])
    expect(registered).toEqual(['CommandOrControl+Shift+P'])
  })
})
