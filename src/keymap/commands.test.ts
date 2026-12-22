// @vitest-environment node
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
import { i18n } from '@/i18n'
import { createMemoryHistory, createRouter } from 'vue-router'

function deps(over: Partial<CommandDeps> = {}): CommandDeps {
  return {
    router: { push: vi.fn() },
    settings: {
      sidebarCollapsed: false,
      soundsMuted: false,
      taskSort: 'own',
      taskGrouping: 'lastWorked',
      showMyDay: true,
    },
    ui: useUiStore(),
    timerControls: {
      toggle: vi.fn(async () => {}),
      stopAll: vi.fn(async () => {}),
      startPrevious: vi.fn(async () => {}),
    },
    breaks: { toggle: vi.fn(async () => {}) },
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

  it('sets the task list order and headings', () => {
    const settings: CommandDeps['settings'] = {
      sidebarCollapsed: false,
      soundsMuted: false,
      taskSort: 'own',
      taskGrouping: 'lastWorked',
      showMyDay: true,
    }
    const commands = createCommands(deps({ settings }))
    commands.get('tasks.sort.due')!.run()
    commands.get('tasks.group.none')!.run()
    expect(settings.taskSort).toBe('due')
    expect(settings.taskGrouping).toBe('none')
  })

  it('registers every v1 command', () => {
    const ids = [...createCommands(deps()).keys()].sort()
    expect(ids).toEqual(
      [
        'app.quit',
        'break.toggle',
        'keymap.edit',
        'nav.aiChat',
        'nav.calendar',
        'nav.clients',
        'nav.history',
        'nav.issues',
        'nav.myDay',
        'nav.notes',
        'nav.dashboard',
        'nav.dayReview',
        'nav.settings',
        'nav.tasks',
        'nav.workspaces',
        'note.new',
        'palette.open',
        'search.open',
        'shortcuts.show',
        'sidebar.toggle',
        'sound.mute',
        'task.new',
        'tasks.group.due',
        'tasks.group.lastWorked',
        'tasks.group.none',
        'tasks.sort.created',
        'tasks.sort.due',
        'tasks.sort.lastWorked',
        'tasks.sort.own',
        'tasks.sort.title',
        'timer.previous',
        'timer.stopAll',
        'timer.toggle',
      ].sort(),
    )
  })

  it('toggles the notes panel instead of going to the notes page', () => {
    const router = { push: vi.fn() }
    const d = deps({ router, desktop: false })
    const command = createCommands(d).get('nav.notes')!
    expect(command.desktopOnly).toBeFalsy()
    command.run()
    expect(d.togglePanel).toHaveBeenCalledWith('notes')
    expect(router.push).not.toHaveBeenCalled()
  })

  it('opens the new-note dialog once the notes page is reached', async () => {
    const router = { push: vi.fn(async () => undefined) }
    const d = deps({ router })
    await createCommands(d).get('note.new')!.run()
    expect(router.push).toHaveBeenCalledWith('/notes')
    expect(d.ui.newNoteOpen).toBe(true)
  })

  it('opens it when already on the page, but not when a guard refused the way', async () => {
    const here = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/notes', component: {} }],
    })
    await here.push('/notes')
    const onPage = deps({ router: here })
    await createCommands(onPage).get('note.new')!.run()
    expect(onPage.ui.newNoteOpen).toBe(true)

    const guarded = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: '/notes', component: {} }],
    })
    guarded.beforeEach(() => false)
    onPage.ui.closeNewNote() // the same store
    const refused = deps({ router: guarded })
    await createCommands(refused).get('note.new')!.run()
    expect(refused.ui.newNoteOpen).toBe(false)
  })

  it('labels the note commands in both languages', () => {
    const t = (key: string, locale: 'en' | 'de') => i18n.global.t(key, {}, { locale })
    expect(t('cmd.nav.notes', 'en')).toBe('Go to Notes')
    expect(t('cmd.nav.notes', 'de')).toBe('Zu Notizen')
    expect(t('cmd.note.new', 'en')).toBe('New note')
    expect(t('cmd.note.new', 'de')).toBe('Neue Notiz')
  })

  it('mutes and unmutes the sounds', () => {
    const settings: CommandDeps['settings'] = {
      sidebarCollapsed: false,
      soundsMuted: false,
      taskSort: 'own',
      taskGrouping: 'lastWorked',
      showMyDay: true,
    }
    const mute = createCommands(deps({ settings })).get('sound.mute')!
    mute.run()
    expect(settings.soundsMuted).toBe(true)
    mute.run()
    expect(settings.soundsMuted).toBe(false)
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

  it('palette_open_and_search_open_open_the_same_palette', () => {
    const d = deps()
    const spy = vi.spyOn(d.ui, 'openSearch')
    const commands = createCommands(d)
    commands.get('palette.open')!.run()
    expect(spy).toHaveBeenCalledTimes(1)
    commands.get('search.open')!.run()
    expect(spy).toHaveBeenCalledTimes(2)
  })

  it('break_toggle_runs_the_break_dep', async () => {
    const d = deps()
    await createCommands(d).get('break.toggle')!.run()
    expect(d.breaks.toggle).toHaveBeenCalledOnce()
  })

  it('timer_previous_runs_start_previous', async () => {
    const d = deps()
    await createCommands(d).get('timer.previous')!.run()
    expect(d.timerControls.startPrevious).toHaveBeenCalledOnce()
  })

  it('shortcuts_show_opens_the_list', () => {
    const d = deps()
    createCommands(d).get('shortcuts.show')!.run()
    expect(d.ui.shortcutsOpen).toBe(true)
    d.ui.closeShortcuts()
    expect(d.ui.shortcutsOpen).toBe(false)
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

  it('toggles the day review panel, on desktop and web', () => {
    const d = deps({ desktop: false })
    const command = createCommands(d).get('nav.dayReview')!
    expect(command.desktopOnly).toBeFalsy()
    command.run()
    expect(d.togglePanel).toHaveBeenCalledWith('day-review')
  })

  it('offers the AI chat once the account has it and it is on, on the web too', () => {
    const enabled = (over: Partial<CommandDeps>) =>
      createCommands(deps(over)).get('nav.aiChat')!.enabled!()
    expect(enabled({ desktop: true, aiChatShown: () => true })).toBe(true)
    expect(enabled({ desktop: true, aiChatShown: () => false })).toBe(false)
    expect(enabled({ desktop: false, aiChatShown: () => true })).toBe(true)
    expect(createCommands(deps()).get('nav.aiChat')!.desktopOnly).toBeFalsy()
    const d = deps()
    createCommands(d).get('nav.aiChat')!.run()
    expect(d.togglePanel).toHaveBeenCalledWith('ai-chat')
  })

  it('offers My Day only while it is not hidden, following the setting live', () => {
    const d = deps()
    const myDay = createCommands(d).get('nav.myDay')!
    runCommand(myDay, 'nav.myDay')
    expect(d.router.push).toHaveBeenCalledWith('/my-day')
    d.settings.showMyDay = false
    expect(myDay.enabled!()).toBe(false)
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

  it('binds the new commands', () => {
    const keyOf = (c: string) => DEFAULT_KEYMAP.filter((r) => r.command === c).at(-1)?.keys
    expect(keyOf('palette.open')).toBe('mod-k')
    expect(keyOf('break.toggle')).toBe('mod-alt-b')
    expect(keyOf('timer.previous')).toBe('mod-alt-p')
    expect(keyOf('shortcuts.show')).toBe('mod-slash')
    expect(keyOf('search.open')).toBe('mod-shift-f')
  })

  it('carries no when on any default: the dispatcher rests keys behind a dialog', () => {
    for (const r of DEFAULT_KEYMAP) expect(r.when, r.command ?? '').toBeUndefined()
  })

  it('lets only the two palette commands fire inside a dialog', () => {
    const commands = createCommands(deps())
    const inDialogs = [...commands.values()].filter((c) => c.inDialogs).map((c) => c.id)
    expect(inDialogs.sort()).toEqual(['palette.open', 'search.open'])
  })
})
