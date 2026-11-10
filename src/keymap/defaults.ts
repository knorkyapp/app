import type { KeymapRecord } from './schema'

const NOT_MODAL = '!modalOpen'

/**
 * The shipped keymap. Deliberately free of prefix overlap (no binding is the
 * first stroke of another), so no default ever waits out the chord timeout.
 * `app.quit` ships unbound on purpose.
 */
export const DEFAULT_KEYMAP: readonly KeymapRecord[] = [
  // the two palette keys work in a dialog too: the palette is the way in to
  // everything else, and a dialog is exactly where a key user needs it
  { keys: 'mod-k', command: 'palette.open' },
  { keys: 'mod-shift-f', command: 'search.open' },
  // everything below rests while a dialog is open, so a key never acts on the
  // page behind it
  { keys: 'mod-n', command: 'task.new', when: NOT_MODAL },
  // Ctrl/Cmd+Alt+T, not +Shift+T: this is the one binding registered OS-wide, and
  // Shift+T would take "reopen closed tab" away from every browser. Ctrl+Alt is
  // the family other trackers use for their global toggle (Harvest, ManicTime).
  { keys: 'mod-alt-t', command: 'timer.toggle', global: true },
  { keys: 'mod-alt-p', command: 'timer.previous', when: NOT_MODAL },
  { keys: 'mod-alt-b', command: 'break.toggle', when: NOT_MODAL },
  { keys: 'mod-shift-s', command: 'timer.stopAll', when: NOT_MODAL },
  { keys: 'mod-b', command: 'sidebar.toggle', when: NOT_MODAL },
  { keys: 'mod-1', command: 'nav.tasks', when: NOT_MODAL },
  { keys: 'mod-2', command: 'nav.dashboard', when: NOT_MODAL },
  { keys: 'mod-3', command: 'nav.calendar', when: NOT_MODAL },
  { keys: 'mod-4', command: 'nav.history', when: NOT_MODAL },
  { keys: 'mod-5', command: 'nav.clients', when: NOT_MODAL },
  { keys: 'mod-6', command: 'nav.workspaces', when: NOT_MODAL },
  { keys: 'mod-7', command: 'nav.issues', when: NOT_MODAL },
  { keys: 'mod-comma', command: 'nav.settings', when: NOT_MODAL },
  { keys: 'mod-slash', command: 'shortcuts.show', when: NOT_MODAL },
  { keys: 'mod-alt-k', command: 'keymap.edit', when: NOT_MODAL },
] as const
