import { describe, it, expect, beforeEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import {
  createCommands,
  knownCommands,
  runCommand,
  type CommandDeps,
  type Command,
} from './commands'
import { DEFAULT_KEYMAP } from './defaults'
import { validateKeymap } from './schema'
import { useUiStore } from '@/stores/ui'

function deps(over: Partial<CommandDeps> = {}): CommandDeps {
  return {
    router: { push: vi.fn() },
    settings: { sidebarCollapsed: false },
    ui: useUiStore(),
    timerControls: { toggle: vi.fn(async () => {}), stopAll: vi.fn(async () => {}) },
    desktop: true,
    canAddTask: () => true,
    openKeymapFile: vi.fn(),
    quit: vi.fn(),
    togglePanel: vi.fn(),
    ...over,
  }
}

describe('createCommands', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('registers every v1 command', () => {
    const ids = [...createCommands(deps()).keys()].sort()
    expect(ids).toEqual(
      [
        'app.quit',
        'keymap.edit',
        'nav.calendar',
        'nav.clients',
        'nav.history',
        'nav.issues',
        'nav.dashboard',
        'nav.settings',
        'nav.tasks',
        'nav.workspaces',
        'search.open',
        'sidebar.toggle',
        'task.new',
        'timer.stopAll',
        'timer.toggle',
      ].sort(),
    )
  })

  it('gives every command an i18n label key', () => {
    for (const cmd of createCommands(deps()).values()) {
      expect(cmd.labelKey).toBe(`cmd.${cmd.id}`)
    }
  })

  it('opens the search palette through the ui store', () => {
    const d = deps()
    createCommands(d).get('search.open')!.run()
    expect(d.ui.searchOpen).toBe(true)
  })

  it('opens the add-task modal through the ui store', () => {
    const d = deps()
    createCommands(d).get('task.new')!.run()
    expect(d.ui.addTaskOpen).toBe(true)
  })

  it('delegates the timer commands to the shared controls', async () => {
    const d = deps()
    const commands = createCommands(d)
    await commands.get('timer.toggle')!.run()
    await commands.get('timer.stopAll')!.run()
    expect(d.timerControls.toggle).toHaveBeenCalledOnce()
    expect(d.timerControls.stopAll).toHaveBeenCalledOnce()
  })

  it('flips the sidebar flag', () => {
    const d = deps()
    createCommands(d).get('sidebar.toggle')!.run()
    expect(d.settings.sidebarCollapsed).toBe(true)
  })

  it('goes to Reports with the command that was the Dashboard', () => {
    const d = deps()
    createCommands(d).get('nav.dashboard')!.run()
    expect(d.router.push).toHaveBeenCalledWith('/reports')
  })

  it('navigates', () => {
    const d = deps()
    createCommands(d).get('nav.calendar')!.run()
    expect(d.router.push).toHaveBeenCalledWith('/calendar')
  })

  it('marks only timer.toggle as global-capable', () => {
    const commands = createCommands(deps())
    const capable = [...commands.values()].filter((c) => c.globalCapable).map((c) => c.id)
    expect(capable).toEqual(['timer.toggle'])
  })

  it('disables app.quit off the desktop', () => {
    expect(createCommands(deps({ desktop: false })).get('app.quit')!.enabled!()).toBe(false)
    expect(createCommands(deps({ desktop: true })).get('app.quit')!.enabled!()).toBe(true)
  })

  it('disables nav.issues off the desktop — Linear talks to plugin-http and the OS credential store', () => {
    expect(createCommands(deps({ desktop: false })).get('nav.issues')!.enabled!()).toBe(false)
    expect(createCommands(deps({ desktop: true })).get('nav.issues')!.enabled!()).toBe(true)
  })

  it('toggles the Issues panel rather than navigating to a full page', () => {
    const d = deps()
    createCommands(d).get('nav.issues')!.run()
    expect(d.togglePanel).toHaveBeenCalledWith('issues')
  })

  it('disables task.new when there is nowhere to put a task, the same guard the Add Task button uses', () => {
    expect(createCommands(deps({ canAddTask: () => false })).get('task.new')!.enabled!()).toBe(
      false,
    )
    expect(createCommands(deps({ canAddTask: () => true })).get('task.new')!.enabled!()).toBe(true)
  })
})

describe('runCommand', () => {
  it('does nothing for an unknown command', () => {
    expect(() => runCommand(undefined, 'ghost')).not.toThrow()
  })

  it('skips a disabled command without running it', () => {
    const run = vi.fn()
    const cmd: Command = { id: 'x', labelKey: 'cmd.x', run, enabled: () => false }
    runCommand(cmd, 'x')
    expect(run).not.toHaveBeenCalled()
  })

  it('logs and does not throw when the command throws synchronously', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const cmd: Command = {
      id: 'x',
      labelKey: 'cmd.x',
      run: () => {
        throw new Error('boom')
      },
    }
    expect(() => runCommand(cmd, 'x')).not.toThrow()
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('x'), expect.any(Error))
    errorSpy.mockRestore()
  })

  it('logs rather than producing an unhandled rejection when the command rejects', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const cmd: Command = {
      id: 'x',
      labelKey: 'cmd.x',
      run: () => Promise.reject(new Error('async boom')),
    }
    runCommand(cmd, 'x')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('x'), expect.any(Error))
    errorSpy.mockRestore()
  })
})

describe('DEFAULT_KEYMAP', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('validates against the registry', () => {
    const { records, problems } = validateKeymap(
      DEFAULT_KEYMAP,
      knownCommands(createCommands(deps())),
    )
    expect(problems).toEqual([])
    expect(records).toHaveLength(DEFAULT_KEYMAP.length)
  })

  it('leaves app.quit unbound', () => {
    expect(DEFAULT_KEYMAP.some((r) => r.command === 'app.quit')).toBe(false)
  })

  it('contains no binding that prefixes another', () => {
    const keys = DEFAULT_KEYMAP.map((r) => r.keys)
    for (const a of keys) {
      for (const b of keys) {
        if (a !== b) expect(b.startsWith(`${a} `)).toBe(false)
      }
    }
  })
})
