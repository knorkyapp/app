import { isNavigationFailure, NavigationFailureType } from 'vue-router'
import type { useUiStore } from '@/stores/ui'
import type { KnownCommands } from './schema'
import { createLogger } from '@/utils/log'
import { TASK_GROUPINGS, TASK_SORTS, type TaskGrouping, type TaskSort } from '@/utils/taskOrder'

const log = createLogger('keymap')

/** One named, bindable action. */
export interface Command {
  id: string
  /** i18n key, always `cmd.<id>` */
  labelKey: string
  run: () => void | Promise<void>
  /** false hides the command from dispatch (e.g. desktop-only actions on web) */
  enabled?: () => boolean
  /** may be registered as an OS-global shortcut */
  globalCapable?: boolean
  /** still fires from a key while the open dialog is the palette itself (so a
   *  repeated Ctrl+K is swallowed); in any other dialog it rests like every key */
  inDialogs?: boolean
  /** exists only in the desktop app: not listed among the web's shortcuts */
  desktopOnly?: boolean
}

export interface CommandDeps {
  router: { push(path: string): unknown }
  settings: {
    sidebarCollapsed: boolean
    soundsMuted: boolean
    taskSort: TaskSort
    taskGrouping: TaskGrouping
    /** off: the user hid My Day, so nothing leads there */
    showMyDay: boolean
  }
  ui: ReturnType<typeof useUiStore>
  timerControls: {
    toggle(): Promise<void>
    stopAll(): Promise<void>
    startPrevious(): Promise<void>
  }
  breaks: { toggle(): Promise<void> }
  desktop: boolean
  /** whether Add Task has anywhere to put a task: a project, or a client (whose
   *  tasks need none) */
  canAddTask: () => boolean
  openKeymapFile: () => void | Promise<void>
  quit: () => void | Promise<void>
  togglePanel: (id: string) => void
  /** the AI chat can open: the account has it and the user turned it on */
  aiChatShown?: () => boolean
}

/**
 * Run a command the same way regardless of caller: respects `enabled`, and
 * never lets a throw or rejection escape uncaught. Shared by the in-app
 * dispatcher and the OS-global shortcut handler, so neither can drift from
 * the other's error handling.
 */
export function runCommand(command: Command | undefined, label: string): void {
  if (!command || command.enabled?.() === false) return
  try {
    const result = command.run()
    if (result) {
      void Promise.resolve(result).catch((err) => {
        log.error(`command "${label}" rejected`, err)
      })
    }
  } catch (err) {
    log.error(`command "${label}" threw`, err)
  }
}

const NAV_ROUTES: Record<string, string> = {
  'nav.tasks': '/',
  // the id stays: users' own key bindings are stored under it
  'nav.dashboard': '/reports',
  'nav.calendar': '/calendar',
  'nav.history': '/history',
  'nav.clients': '/clients',
  'nav.workspaces': '/settings/workspaces',
  'nav.settings': '/settings',
}

/**
 * Build the command registry. A pure factory so tests can pass fakes — this is
 * the only keymap module that knows anything about the application.
 */
export function createCommands(deps: CommandDeps): Map<string, Command> {
  const define = (
    id: string,
    run: Command['run'],
    extra: Partial<Pick<Command, 'enabled' | 'globalCapable' | 'desktopOnly' | 'inDialogs'>> = {},
  ): [string, Command] => [id, { id, labelKey: `cmd.${id}`, run, ...extra }]

  return new Map<string, Command>([
    define('search.open', () => deps.ui.openSearch(), { inDialogs: true }),
    define('palette.open', () => deps.ui.openSearch(), { inDialogs: true }),
    define('break.toggle', () => deps.breaks.toggle()),
    define('timer.previous', () => deps.timerControls.startPrevious()),
    define('shortcuts.show', () => deps.ui.openShortcuts()),
    define('task.new', () => deps.ui.openAddTask(), { enabled: () => deps.canAddTask() }),
    // the dialog lives on the notes page: go there, then open it
    define('note.new', async () => {
      const failure = await deps.router.push('/notes')
      // already on the page is fine; a refused navigation (a guard) opens nothing
      if (failure && !isNavigationFailure(failure, NavigationFailureType.duplicated)) return
      deps.ui.openNewNote()
    }),
    define('timer.toggle', () => deps.timerControls.toggle(), { globalCapable: true }),
    define('timer.stopAll', () => deps.timerControls.stopAll()),
    define('sidebar.toggle', () => {
      deps.settings.sidebarCollapsed = !deps.settings.sidebarCollapsed
    }),
    define('sound.mute', () => {
      deps.settings.soundsMuted = !deps.settings.soundsMuted
    }),
    // the task list's order and headings, as the sort menu sets them
    ...TASK_SORTS.map((sort) =>
      define(`tasks.sort.${sort}`, () => {
        deps.settings.taskSort = sort
      }),
    ),
    ...TASK_GROUPINGS.map((grouping) =>
      define(`tasks.group.${grouping}`, () => {
        deps.settings.taskGrouping = grouping
      }),
    ),
    ...Object.entries(NAV_ROUTES).map(([id, path]) =>
      define(id, () => {
        deps.router.push(path)
      }),
    ),
    define('nav.myDay', () => void deps.router.push('/my-day'), {
      enabled: () => deps.settings.showMyDay,
    }),
    // the Issues panel talks to Linear/GitHub over @tauri-apps/plugin-http and needs
    // the OS credential store — neither exists on web, so the command must be
    // unreachable there the same way app.quit is
    define('nav.issues', () => deps.togglePanel('issues'), {
      enabled: () => deps.desktop,
      desktopOnly: true,
    }),
    define('nav.dayReview', () => deps.togglePanel('day-review')),
    // the id stays: users' own key bindings are stored under it
    define('nav.notes', () => deps.togglePanel('notes')),
    define('nav.aiChat', () => deps.togglePanel('ai-chat'), {
      enabled: () => deps.aiChatShown?.() ?? false,
    }),
    define('keymap.edit', () => deps.openKeymapFile()),
    define('app.quit', () => deps.quit(), { enabled: () => deps.desktop, desktopOnly: true }),
  ])
}

/** The id sets `validateKeymap` needs. */
export function knownCommands(commands: Map<string, Command>): KnownCommands {
  return {
    commands: new Set(commands.keys()),
    globalCapable: new Set([...commands.values()].filter((c) => c.globalCapable).map((c) => c.id)),
  }
}
