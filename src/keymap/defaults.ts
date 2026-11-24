import type { KeymapRecord } from './schema'

/**
 * The shipped keymap. Deliberately free of prefix overlap (no binding is the
 * first stroke of another), so no default ever waits out the chord timeout.
 * `app.quit` ships unbound on purpose.
 */
export const DEFAULT_KEYMAP: readonly KeymapRecord[] = [
  // No defaults carry a `when`: the dispatcher rests every key while a dialog
  // is open (the palette's own keys only act on the palette: `inDialogs`), so
  // rebinds are covered too.
  { keys: 'mod-k', command: 'palette.open' },
  { keys: 'mod-shift-f', command: 'search.open' },
  { keys: 'mod-n', command: 'task.new' },
  // Ctrl/Cmd+Alt+T, not +Shift+T: this is the one binding registered OS-wide, and
  // Shift+T would take "reopen closed tab" away from every browser. Ctrl+Alt is
  // the family other trackers use for their global toggle (Harvest, ManicTime).
  { keys: 'mod-alt-t', command: 'timer.toggle', global: true },
  { keys: 'mod-alt-p', command: 'timer.previous' },
  { keys: 'mod-alt-b', command: 'break.toggle' },
  { keys: 'mod-shift-s', command: 'timer.stopAll' },
  { keys: 'mod-b', command: 'sidebar.toggle' },
  { keys: 'mod-1', command: 'nav.tasks' },
  { keys: 'mod-2', command: 'nav.dashboard' },
  { keys: 'mod-3', command: 'nav.calendar' },
  { keys: 'mod-4', command: 'nav.history' },
  { keys: 'mod-5', command: 'nav.clients' },
  { keys: 'mod-6', command: 'nav.workspaces' },
  { keys: 'mod-7', command: 'nav.issues' },
  { keys: 'mod-8', command: 'nav.myDay' },
  { keys: 'mod-comma', command: 'nav.settings' },
  // A German keyboard types "/" as Shift+7, which Ctrl+/ does not match (the
  // event carries shift). The last binding is the one shown, so this goes first.
  { keys: 'mod-shift-7', command: 'shortcuts.show' },
  { keys: 'mod-slash', command: 'shortcuts.show' },
  { keys: 'mod-alt-k', command: 'keymap.edit' },
] as const
