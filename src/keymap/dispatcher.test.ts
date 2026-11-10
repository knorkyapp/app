import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createDispatcher, installDispatcher, type DispatcherDeps } from './dispatcher'
import { resolveKeymap } from './resolve'
import type { Command } from './commands'
import type { KeymapRecord } from './schema'
import { DEFAULT_KEYMAP } from './defaults'

function setup(records: KeymapRecord[], over: Partial<DispatcherDeps> = {}) {
  const ran: string[] = []
  const { bindings } = resolveKeymap(records, [])
  const deps: DispatcherDeps = {
    getBindings: () => bindings,
    getCommand: (id): Command => ({
      id,
      labelKey: `cmd.${id}`,
      run: () => {
        ran.push(id)
      },
    }),
    readContext: () => ({ editing: false, modalOpen: false }),
    isMac: false,
    ...over,
  }
  return { ran, dispatcher: createDispatcher(deps) }
}

const press = (init: Partial<KeyboardEventInit> & { key: string; code: string }) =>
  new KeyboardEvent('keydown', { ...init, cancelable: true })

describe('dispatcher', () => {
  it('runs the command bound to a single stroke', () => {
    const { ran, dispatcher } = setup([{ keys: 'mod-k', command: 'search.open' }])
    const e = press({ key: 'k', code: 'KeyK', ctrlKey: true })
    dispatcher.handleKeydown(e)
    expect(ran).toEqual(['search.open'])
    expect(e.defaultPrevented).toBe(true)
  })

  it('opens the shortcut list from a US Ctrl+/ and a German Ctrl+Shift+7', () => {
    const records = DEFAULT_KEYMAP.filter((r) => r.command === 'shortcuts.show')
    const us = setup([...records])
    us.dispatcher.handleKeydown(press({ key: '/', code: 'Slash', ctrlKey: true }))
    expect(us.ran).toEqual(['shortcuts.show'])
    const de = setup([...records])
    de.dispatcher.handleKeydown(press({ key: '/', code: 'Digit7', ctrlKey: true, shiftKey: true }))
    expect(de.ran).toEqual(['shortcuts.show'])
  })

  it('leaves a German Ctrl+- (zoom out) to the browser', () => {
    const { ran, dispatcher } = setup([...DEFAULT_KEYMAP])
    const e = press({ key: '-', code: 'Slash', ctrlKey: true })
    dispatcher.handleKeydown(e)
    expect(ran).toEqual([])
    expect(e.defaultPrevented).toBe(false)
  })

  it('leaves unmatched keys untouched', () => {
    const { ran, dispatcher } = setup([{ keys: 'mod-k', command: 'search.open' }])
    const e = press({ key: 'j', code: 'KeyJ' })
    dispatcher.handleKeydown(e)
    expect(ran).toEqual([])
    expect(e.defaultPrevented).toBe(false)
  })

  it('runs the last matching binding so the user layer wins', () => {
    const ran: string[] = []
    const { bindings } = resolveKeymap(
      [{ keys: 'mod-k', command: 'search.open' }],
      [{ keys: 'mod-k', command: 'task.new' }],
    )
    const dispatcher = createDispatcher({
      getBindings: () => bindings,
      getCommand: (id) => ({
        id,
        labelKey: `cmd.${id}`,
        run: () => {
          ran.push(id)
        },
      }),
      readContext: () => ({ editing: false, modalOpen: false }),
      isMac: false,
    })
    dispatcher.handleKeydown(press({ key: 'k', code: 'KeyK', ctrlKey: true }))
    expect(ran).toEqual(['task.new'])
  })

  it('skips a disabled command and falls through', () => {
    const { bindings } = resolveKeymap([{ keys: 'mod-q', command: 'app.quit' }], [])
    const ran: string[] = []
    const dispatcher = createDispatcher({
      getBindings: () => bindings,
      getCommand: (id) => ({
        id,
        labelKey: `cmd.${id}`,
        run: () => {
          ran.push(id)
        },
        enabled: () => false,
      }),
      readContext: () => ({ editing: false, modalOpen: false }),
      isMac: false,
    })
    const e = press({ key: 'q', code: 'KeyQ', ctrlKey: true })
    dispatcher.handleKeydown(e)
    expect(ran).toEqual([])
    expect(e.defaultPrevented).toBe(false)
  })

  describe('editing suppression', () => {
    const editing = { readContext: () => ({ editing: true, modalOpen: false }) }

    it('suppresses an unmodified binding while typing', () => {
      const { ran, dispatcher } = setup([{ keys: 'n', command: 'task.new' }], editing)
      dispatcher.handleKeydown(press({ key: 'n', code: 'KeyN' }))
      expect(ran).toEqual([])
    })

    it('still fires a modified binding while typing', () => {
      const { ran, dispatcher } = setup([{ keys: 'mod-n', command: 'task.new' }], editing)
      dispatcher.handleKeydown(press({ key: 'n', code: 'KeyN', ctrlKey: true }))
      expect(ran).toEqual(['task.new'])
    })

    it('lets an explicit when override the suppression', () => {
      const { ran, dispatcher } = setup(
        [{ keys: 'n', command: 'task.new', when: 'editing' }],
        editing,
      )
      dispatcher.handleKeydown(press({ key: 'n', code: 'KeyN' }))
      expect(ran).toEqual(['task.new'])
    })
  })

  it('honours a when clause', () => {
    const { ran, dispatcher } = setup(
      [{ keys: 'mod-k', command: 'search.open', when: '!modalOpen' }],
      {
        readContext: () => ({ editing: false, modalOpen: true }),
      },
    )
    dispatcher.handleKeydown(press({ key: 'k', code: 'KeyK', ctrlKey: true }))
    expect(ran).toEqual([])
  })

  describe('dialogs', () => {
    const press1 = () => press({ key: '1', code: 'Digit1', ctrlKey: true })
    const inDialog = { readContext: () => ({ editing: false, modalOpen: true }) }

    it('a_binding_without_when_rests_while_a_dialog_is_open', () => {
      const records: KeymapRecord[] = [{ keys: 'mod-1', command: 'nav.tasks' }]
      const open = setup(records, inDialog)
      open.dispatcher.handleKeydown(press1())
      expect(open.ran).toEqual([])
      const free = setup(records)
      free.dispatcher.handleKeydown(press1())
      expect(free.ran).toEqual(['nav.tasks'])
    })

    const paletteCommand =
      (ran: string[]) =>
      (id: string): Command => ({
        id,
        labelKey: `cmd.${id}`,
        inDialogs: true,
        run: () => {
          ran.push(id)
        },
      })

    it('an_in_dialogs_command_fires_only_when_the_open_dialog_is_the_palette', () => {
      const ran: string[] = []
      const { dispatcher } = setup([{ keys: 'mod-k', command: 'palette.open' }], {
        readContext: () => ({ editing: true, modalOpen: true, paletteOnly: true }),
        getCommand: paletteCommand(ran),
      })
      const e = press({ key: 'k', code: 'KeyK', ctrlKey: true })
      dispatcher.handleKeydown(e)
      expect(ran).toEqual(['palette.open'])
      expect(e.defaultPrevented).toBe(true)
    })

    it('an_in_dialogs_command_rests_in_any_other_dialog', () => {
      const ran: string[] = []
      const { dispatcher } = setup([{ keys: 'mod-k', command: 'palette.open' }], {
        ...inDialog,
        getCommand: paletteCommand(ran),
      })
      const e = press({ key: 'k', code: 'KeyK', ctrlKey: true })
      dispatcher.handleKeydown(e)
      expect(ran).toEqual([])
      expect(e.defaultPrevented).toBe(false)
    })

    it('an_explicit_when_overrides_the_dialog_rule', () => {
      const { ran, dispatcher } = setup(
        [{ keys: 'mod-1', command: 'nav.tasks', when: 'modalOpen' }],
        inDialog,
      )
      dispatcher.handleKeydown(press1())
      expect(ran).toEqual(['nav.tasks'])
    })
  })

  describe('chords', () => {
    beforeEach(() => vi.useFakeTimers())
    afterEach(() => vi.useRealTimers())

    const chordMap = [{ keys: 'ctrl-k ctrl-s', command: 'keymap.edit' }]

    it('runs the command only after the second stroke', () => {
      const { ran, dispatcher } = setup(chordMap)
      const first = press({ key: 'k', code: 'KeyK', ctrlKey: true })
      dispatcher.handleKeydown(first)
      expect(ran).toEqual([])
      expect(first.defaultPrevented).toBe(true)

      dispatcher.handleKeydown(press({ key: 's', code: 'KeyS', ctrlKey: true }))
      expect(ran).toEqual(['keymap.edit'])
    })

    it('reports the pending prefix and clears it', () => {
      const onPendingChange = vi.fn()
      const { dispatcher } = setup(chordMap, { onPendingChange })
      dispatcher.handleKeydown(press({ key: 'k', code: 'KeyK', ctrlKey: true }))
      expect(onPendingChange).toHaveBeenLastCalledWith('Ctrl+K')
      dispatcher.handleKeydown(press({ key: 's', code: 'KeyS', ctrlKey: true }))
      expect(onPendingChange).toHaveBeenLastCalledWith(null)
    })

    it('drops the chord after the timeout', () => {
      const { ran, dispatcher } = setup(chordMap)
      dispatcher.handleKeydown(press({ key: 'k', code: 'KeyK', ctrlKey: true }))
      vi.advanceTimersByTime(1000)
      dispatcher.handleKeydown(press({ key: 's', code: 'KeyS', ctrlKey: true }))
      expect(ran).toEqual([])
    })

    it('cancels on Escape', () => {
      const { ran, dispatcher } = setup(chordMap)
      dispatcher.handleKeydown(press({ key: 'k', code: 'KeyK', ctrlKey: true }))
      dispatcher.handleKeydown(press({ key: 'Escape', code: 'Escape' }))
      dispatcher.handleKeydown(press({ key: 's', code: 'KeyS', ctrlKey: true }))
      expect(ran).toEqual([])
    })

    it('swallows a stroke that fails the chord', () => {
      const { ran, dispatcher } = setup(chordMap)
      dispatcher.handleKeydown(press({ key: 'k', code: 'KeyK', ctrlKey: true }))
      const miss = press({ key: 'x', code: 'KeyX' })
      dispatcher.handleKeydown(miss)
      expect(ran).toEqual([])
      expect(miss.defaultPrevented).toBe(true)
    })

    it('fires a shorter binding once the timeout expires', () => {
      const { ran, dispatcher } = setup([
        { keys: 'ctrl-k', command: 'search.open' },
        { keys: 'ctrl-k ctrl-s', command: 'keymap.edit' },
      ])
      dispatcher.handleKeydown(press({ key: 'k', code: 'KeyK', ctrlKey: true }))
      expect(ran).toEqual([])
      vi.advanceTimersByTime(1000)
      expect(ran).toEqual(['search.open'])
    })

    it('completes the longer chord, not the shorter overlapping default, without throwing', () => {
      // A default 'ctrl-k' -> search.open plus a user chord
      // 'ctrl-k ctrl-s' -> keymap.edit must not crash on the second stroke,
      // must not leak it to the page, and must run the chord command.
      const ran: string[] = []
      const { bindings } = resolveKeymap(
        [{ keys: 'ctrl-k', command: 'search.open' }],
        [{ keys: 'ctrl-k ctrl-s', command: 'keymap.edit' }],
      )
      const dispatcher = createDispatcher({
        getBindings: () => bindings,
        getCommand: (id) => ({
          id,
          labelKey: `cmd.${id}`,
          run: () => {
            ran.push(id)
          },
        }),
        readContext: () => ({ editing: false, modalOpen: false }),
        isMac: false,
      })
      const first = press({ key: 'k', code: 'KeyK', ctrlKey: true })
      expect(() => dispatcher.handleKeydown(first)).not.toThrow()
      expect(ran).toEqual([])
      expect(first.defaultPrevented).toBe(true)

      const second = press({ key: 's', code: 'KeyS', ctrlKey: true })
      expect(() => dispatcher.handleKeydown(second)).not.toThrow()
      expect(ran).toEqual(['keymap.edit'])
      expect(second.defaultPrevented).toBe(true)
    })
  })

  describe('command error handling', () => {
    it('logs and stays usable when a command throws synchronously', () => {
      const ran: string[] = []
      const { bindings } = resolveKeymap(
        [
          { keys: 'mod-k', command: 'a.throws' },
          { keys: 'mod-j', command: 'a.ok' },
        ],
        [],
      )
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const dispatcher = createDispatcher({
        getBindings: () => bindings,
        getCommand: (id) =>
          id === 'a.throws'
            ? {
                id,
                labelKey: `cmd.${id}`,
                run: () => {
                  throw new Error('boom')
                },
              }
            : {
                id,
                labelKey: `cmd.${id}`,
                run: () => {
                  ran.push(id)
                },
              },
        readContext: () => ({ editing: false, modalOpen: false }),
        isMac: false,
      })

      expect(() =>
        dispatcher.handleKeydown(press({ key: 'k', code: 'KeyK', ctrlKey: true })),
      ).not.toThrow()
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('a.throws'), expect.any(Error))

      dispatcher.handleKeydown(press({ key: 'j', code: 'KeyJ', ctrlKey: true }))
      expect(ran).toEqual(['a.ok'])

      errorSpy.mockRestore()
    })

    it('logs and stays usable when a command rejects asynchronously', async () => {
      const ran: string[] = []
      const { bindings } = resolveKeymap(
        [
          { keys: 'mod-k', command: 'a.rejects' },
          { keys: 'mod-j', command: 'a.ok' },
        ],
        [],
      )
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
      const dispatcher = createDispatcher({
        getBindings: () => bindings,
        getCommand: (id) =>
          id === 'a.rejects'
            ? { id, labelKey: `cmd.${id}`, run: () => Promise.reject(new Error('async boom')) }
            : {
                id,
                labelKey: `cmd.${id}`,
                run: () => {
                  ran.push(id)
                },
              },
        readContext: () => ({ editing: false, modalOpen: false }),
        isMac: false,
      })

      dispatcher.handleKeydown(press({ key: 'k', code: 'KeyK', ctrlKey: true }))
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('a.rejects'), expect.any(Error))

      dispatcher.handleKeydown(press({ key: 'j', code: 'KeyJ', ctrlKey: true }))
      expect(ran).toEqual(['a.ok'])

      errorSpy.mockRestore()
    })
  })

  it('skips a global binding, leaving it to the OS, and does not consume the event', () => {
    const { bindings } = resolveKeymap(
      [{ keys: 'mod-shift-t', command: 'timer.toggle', global: true }],
      [],
    )
    const ran: string[] = []
    const dispatcher = createDispatcher({
      getBindings: () => bindings,
      getCommand: (id) => ({
        id,
        labelKey: `cmd.${id}`,
        run: () => {
          ran.push(id)
        },
      }),
      readContext: () => ({ editing: false, modalOpen: false }),
      isMac: false,
    })
    const e = press({ key: 't', code: 'KeyT', ctrlKey: true, shiftKey: true })
    dispatcher.handleKeydown(e)
    expect(ran).toEqual([])
    expect(e.defaultPrevented).toBe(false)
  })

  it('installs and removes a window listener', () => {
    const { bindings } = resolveKeymap([{ keys: 'mod-k', command: 'search.open' }], [])
    const ran: string[] = []
    const uninstall = installDispatcher(window, {
      getBindings: () => bindings,
      getCommand: (id) => ({
        id,
        labelKey: `cmd.${id}`,
        run: () => {
          ran.push(id)
        },
      }),
      readContext: () => ({ editing: false, modalOpen: false }),
      isMac: false,
    })
    window.dispatchEvent(press({ key: 'k', code: 'KeyK', ctrlKey: true }))
    expect(ran).toEqual(['search.open'])
    uninstall()
    window.dispatchEvent(press({ key: 'k', code: 'KeyK', ctrlKey: true }))
    expect(ran).toEqual(['search.open'])
  })
})
