import { parseKeys, resolveStroke, type Stroke } from './stroke'

const KEY_LABELS: Record<string, string> = {
  comma: ',',
  period: '.',
  slash: '/',
  minus: '-',
  equal: '=',
  backslash: '\\',
  bracketleft: '[',
  bracketright: ']',
  quote: "'",
  semicolon: ';',
  backquote: '`',
  up: '↑',
  down: '↓',
  left: '←',
  right: '→',
  escape: 'Esc',
  enter: 'Enter',
  tab: 'Tab',
  space: 'Space',
  backspace: 'Backspace',
  delete: 'Delete',
  home: 'Home',
  end: 'End',
  pageup: 'Page Up',
  pagedown: 'Page Down',
}

function keyLabel(key: string): string {
  return KEY_LABELS[key] ?? key.toUpperCase()
}

function strokeLabel(s: Stroke, isMac: boolean): string {
  const parts: string[] = []
  if (isMac) {
    if (s.ctrl) parts.push('⌃')
    if (s.alt) parts.push('⌥')
    if (s.mod) parts.push('⌘')
    if (s.shift) parts.push('⇧')
    if (s.cmd) parts.push('⌘')
    return `${parts.join('')}${keyLabel(s.key)}`
  }
  if (s.mod || s.ctrl) parts.push('Ctrl')
  if (s.alt) parts.push('Alt')
  if (s.shift) parts.push('Shift')
  if (s.cmd) parts.push('Cmd')
  return [...parts, keyLabel(s.key)].join('+')
}

// key names as the aria-keyshortcuts attribute spells them (UI Events key values)
const ARIA_KEYS: Record<string, string> = {
  up: 'ArrowUp',
  down: 'ArrowDown',
  left: 'ArrowLeft',
  right: 'ArrowRight',
  escape: 'Escape',
  pageup: 'PageUp',
  pagedown: 'PageDown',
}

/**
 * A binding as `aria-keyshortcuts` wants it ("Control+K"). Null for a chord:
 * the attribute has no way to say "this, then that".
 */
export function ariaKeyShortcut(keys: string, isMac: boolean): string | null {
  let chord: Stroke[]
  try {
    chord = parseKeys(keys)
  } catch {
    return null
  }
  if (chord.length !== 1) return null
  const s = resolveStroke(chord[0], isMac)
  const mods = [
    s.ctrl ? 'Control' : null,
    s.alt ? 'Alt' : null,
    s.shift ? 'Shift' : null,
    s.meta ? 'Meta' : null,
  ].filter((m): m is string => m !== null)
  return [...mods, ARIA_KEYS[s.key] ?? keyLabel(s.key)].join('+')
}

/** Human-readable label for a binding; falls back to the raw text if unparseable. */
export function formatBindingText(keys: string, isMac: boolean): string {
  try {
    return parseKeys(keys)
      .map((s) => strokeLabel(s, isMac))
      .join(' ')
  } catch {
    return keys
  }
}
