import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'

vi.mock('@/storage', () => ({ isTauri: () => false }))

import { useKeymapStore } from './keymap'
import { keymapPersistence } from '@/keymap/persistence'
import type { KnownCommands } from '@/keymap/schema'
import { createDispatcher } from '@/keymap/dispatcher'

const known: KnownCommands = {
  commands: new Set([
    'search.open',
    'task.new',
    'timer.toggle',
    'nav.settings',
    'sidebar.toggle',
    'nav.tasks',
  ]),
  globalCapable: new Set(['timer.toggle']),
}

describe('keymap store', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  it('falls back to the defaults with no stored keymap', async () => {
    const keymap = useKeymapStore()
    await keymap.load(known)
    expect(keymap.userRecords).toEqual([])
    expect(keymap.bindings.some((b) => b.command === 'search.open')).toBe(true)
    expect(keymap.problems).toEqual([])
  })

  it('loads a stored user layer', async () => {
    const keymap = useKeymapStore()
    keymap.applyText('[{ "keys": "mod-p", "command": "search.open" }]', known)
    await keymap.save()

    setActivePinia(createPinia())
    const reloaded = useKeymapStore()
    await reloaded.load(known)
    expect(reloaded.userRecords).toHaveLength(1)
    expect(reloaded.bindings.some((b) => b.keys === 'mod-p' && b.source === 'user')).toBe(true)
  })

  it('keeps problems from an invalid file without losing valid records', async () => {
    const keymap = useKeymapStore()
    keymap.applyText(
      '[{ "keys": "mod-p", "command": "search.open" }, { "keys": "mod-x", "command": "nope" }]',
      known,
    )
    expect(keymap.userRecords).toHaveLength(1)
    expect(keymap.problems).toHaveLength(1)
    expect(keymap.problems[0].index).toBe(1)
  })

  it('setBinding unbinds the shipped default for that command', async () => {
    const keymap = useKeymapStore()
    await keymap.load(known)
    await keymap.setBinding('search.open', 'mod-p')

    expect(keymap.userRecords).toEqual([
      { keys: 'mod-shift-f', command: null },
      { keys: 'mod-p', command: 'search.open' },
    ])
    const keys = keymap.bindings.filter((b) => b.command === 'search.open').map((b) => b.keys)
    expect(keys).toEqual(['mod-p'])
  })

  it('setBinding replaces an earlier user binding for the same command', async () => {
    const keymap = useKeymapStore()
    await keymap.load(known)
    await keymap.setBinding('search.open', 'mod-p')
    await keymap.setBinding('search.open', 'mod-o')
    expect(keymap.userRecords.filter((r) => r.command === 'search.open')).toHaveLength(1)
    expect(keymap.bindings.filter((b) => b.command === 'search.open').map((b) => b.keys)).toEqual([
      'mod-o',
    ])
  })

  it('clearBinding leaves the command unbound', async () => {
    const keymap = useKeymapStore()
    await keymap.load(known)
    await keymap.clearBinding('search.open')
    expect(keymap.bindings.some((b) => b.command === 'search.open')).toBe(false)
  })

  it('resetAll drops the user layer', async () => {
    const keymap = useKeymapStore()
    await keymap.load(known)
    await keymap.setBinding('search.open', 'mod-p')
    await keymap.resetAll()
    expect(keymap.userRecords).toEqual([])
    expect(keymap.bindings.filter((b) => b.command === 'search.open').map((b) => b.keys)).toEqual([
      'mod-shift-f',
    ])
  })

  it('exposes conflicts', async () => {
    const keymap = useKeymapStore()
    await keymap.load(known)
    keymap.applyText('[{ "keys": "mod-shift-f", "command": "task.new" }]', known)
    expect(keymap.conflicts.map((c) => c.keys)).toContain('mod-shift-f')
  })

  it("setBinding to the command's own live default is a no-op", async () => {
    const keymap = useKeymapStore()
    await keymap.load(known)
    await keymap.setBinding('search.open', 'mod-shift-f')

    expect(keymap.userRecords).toEqual([])
    const searchBindings = keymap.bindings.filter((b) => b.command === 'search.open')
    expect(searchBindings).toHaveLength(1)
    expect(searchBindings[0].source).toBe('default')
    expect(keymap.conflicts).toEqual([])
  })

  it('clearBinding after a rebind-to-own-default still unbinds the command', async () => {
    const keymap = useKeymapStore()
    await keymap.load(known)
    await keymap.setBinding('search.open', 'mod-shift-f')
    await keymap.clearBinding('search.open')
    expect(keymap.bindings.some((b) => b.command === 'search.open')).toBe(false)
  })

  it('keeps a rejected raw record verbatim across an unrelated write', async () => {
    const keymap = useKeymapStore()
    keymap.applyText(
      '[{ "keys": "mod-p", "command": "search.open" }, { "key": "mod-x", "command": "task.new" }]',
      known,
    )
    expect(keymap.problems).toHaveLength(1)
    await keymap.clearBinding('search.open')

    // read back exactly what was written, the way the file watcher would
    const raw = await keymapPersistence.read()
    const written = JSON.parse(raw ?? '[]')
    expect(written).toContainEqual({ key: 'mod-x', command: 'task.new' })
  })

  it('preserves global: true when rebinding a global-capable command', async () => {
    const keymap = useKeymapStore()
    await keymap.load(known)
    await keymap.setBinding('timer.toggle', 'mod-shift-x')

    const written = keymap.userRecords.find((r) => r.command === 'timer.toggle')
    expect(written).toEqual({ keys: 'mod-shift-x', command: 'timer.toggle', global: true })
    const resolved = keymap.bindings.find((b) => b.command === 'timer.toggle')
    expect(resolved?.global).toBe(true)
  })

  it('does not mark a non-global-capable command as global on rebind', async () => {
    const keymap = useKeymapStore()
    await keymap.load(known)
    await keymap.setBinding('search.open', 'mod-p')

    const written = keymap.userRecords.find((r) => r.command === 'search.open')
    expect(written).toEqual({ keys: 'mod-p', command: 'search.open' })
  })

  it('drops global: true when rebinding a global-capable command to a modifier-less stroke', async () => {
    // a bare "a" would otherwise become a system-wide OS hotkey (or a silently
    // dead binding if the OS refuses it) — the rebind must still succeed, just
    // as a normal in-app binding instead of a global one
    const keymap = useKeymapStore()
    await keymap.load(known)
    await keymap.setBinding('timer.toggle', 'a')

    const written = keymap.userRecords.find((r) => r.command === 'timer.toggle')
    expect(written).toEqual({ keys: 'a', command: 'timer.toggle' })
    const resolved = keymap.bindings.find((b) => b.command === 'timer.toggle')
    expect(resolved?.global).toBe(false)
  })

  it('still preserves global: true when rebinding a global-capable command to a modified stroke', async () => {
    const keymap = useKeymapStore()
    await keymap.load(known)
    await keymap.setBinding('timer.toggle', 'mod-shift-g')

    const written = keymap.userRecords.find((r) => r.command === 'timer.toggle')
    expect(written).toEqual({ keys: 'mod-shift-g', command: 'timer.toggle', global: true })
    const resolved = keymap.bindings.find((b) => b.command === 'timer.toggle')
    expect(resolved?.global).toBe(true)
  })

  function dispatcherFor(keymap: ReturnType<typeof useKeymapStore>, modalOpen: boolean) {
    const ran: string[] = []
    const dispatcher = createDispatcher({
      getBindings: () => keymap.bindings,
      getCommand: (id) => ({ id, labelKey: `cmd.${id}`, run: () => void ran.push(id) }),
      readContext: () => ({ editing: false, modalOpen }),
      isMac: false,
    })
    return { ran, dispatcher }
  }
  const press = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init)

  it('clearing_a_default_binding_removes_it', async () => {
    const keymap = useKeymapStore()
    await keymap.load(known)
    await keymap.clearBinding('nav.tasks')
    expect(keymap.bindings.some((b) => b.command === 'nav.tasks')).toBe(false)
    const { ran, dispatcher } = dispatcherFor(keymap, false)
    dispatcher.handleKeydown(press({ key: '1', code: 'Digit1', ctrlKey: true }))
    expect(ran).toEqual([])
  })

  it('a_rebound_key_rests_while_a_dialog_is_open', async () => {
    const keymap = useKeymapStore()
    await keymap.load(known)
    await keymap.setBinding('nav.tasks', 'mod-9')
    const stroke = press({ key: '9', code: 'Digit9', ctrlKey: true })
    const open = dispatcherFor(keymap, true)
    open.dispatcher.handleKeydown(stroke)
    expect(open.ran).toEqual([])
    const free = dispatcherFor(keymap, false)
    free.dispatcher.handleKeydown(press({ key: '9', code: 'Digit9', ctrlKey: true }))
    expect(free.ran).toEqual(['nav.tasks'])
  })
})
