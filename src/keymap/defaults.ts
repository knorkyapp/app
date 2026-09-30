import type { KeymapRecord } from './schema'

/**
 * The shipped keymap. Deliberately free of prefix overlap (no binding is the
 * first stroke of another), so no default ever waits out the chord timeout.
 * `app.quit` ships unbound on purpose.
 */
export const DEFAULT_KEYMAP: readonly KeymapRecord[] = [
  { keys: 'mod-shift-f', command: 'search.open' },
  { keys: 'mod-n', command: 'task.new' },
  // Ctrl/Cmd+Alt+T, not +Shift+T: this is the one binding registered OS-wide, and
  // Shift+T would take "reopen closed tab" away from every browser. Ctrl+Alt is
  // the family other trackers use for their global toggle (Harvest, ManicTime).
  { keys: 'mod-alt-t', command: 'timer.toggle', global: true },
  { keys: 'mod-shift-s', command: 'timer.stopAll' },
  { keys: 'mod-b', command: 'sidebar.toggle' },
  { keys: 'mod-1', command: 'nav.tasks' },
  { keys: 'mod-2', command: 'nav.dashboard' },
  { keys: 'mod-3', command: 'nav.calendar' },
  { keys: 'mod-4', command: 'nav.history' },
  { keys: 'mod-5', command: 'nav.clients' },
  { keys: 'mod-6', command: 'nav.workspaces' },
  { keys: 'mod-7', command: 'nav.issues' },
  { keys: 'mod-comma', command: 'nav.settings' },
  { keys: 'mod-alt-k', command: 'keymap.edit' },
] as const
