/**
 * Stroke parsing and keyboard-event normalization.
 *
 * A binding's `keys` is one or more strokes ("ctrl-k ctrl-s"). A stroke keeps
 * `mod` abstract (Cmd on macOS, Ctrl elsewhere) so the same file works on every
 * platform; `resolveStroke` collapses it to concrete modifiers at match time.
 */

/** A binding stroke exactly as written in the keymap. */
export interface Stroke {
  mod: boolean
  ctrl: boolean
  alt: boolean
  shift: boolean
  cmd: boolean
  key: string
}

/** A platform-resolved stroke, comparable with a KeyboardEvent. */
export interface MatchStroke {
  ctrl: boolean
  alt: boolean
  shift: boolean
  meta: boolean
  key: string
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz'.split('')
const DIGITS = '0123456789'.split('')
const FUNCTION_KEYS = Array.from({ length: 12 }, (_, i) => `f${i + 1}`)
const NAMED = [
  'escape',
  'enter',
  'tab',
  'space',
  'backspace',
  'delete',
  'up',
  'down',
  'left',
  'right',
  'home',
  'end',
  'pageup',
  'pagedown',
  'comma',
  'period',
  'slash',
  'minus',
  'equal',
  'backslash',
  'bracketleft',
  'bracketright',
  'quote',
  'semicolon',
  'backquote',
]

/** Every key name a binding may use. */
export const KEY_NAMES: ReadonlySet<string> = new Set([
  ...LETTERS,
  ...DIGITS,
  ...FUNCTION_KEYS,
  ...NAMED,
])

const MODIFIERS = ['mod', 'ctrl', 'alt', 'shift', 'cmd'] as const
type Modifier = (typeof MODIFIERS)[number]

// KeyboardEvent.key values that are not literal characters
const KEY_ALIASES: Record<string, string> = {
  ' ': 'space',
  esc: 'escape',
  arrowup: 'up',
  arrowdown: 'down',
  arrowleft: 'left',
  arrowright: 'right',
  del: 'delete',
  ',': 'comma',
  '.': 'period',
  '/': 'slash',
  '-': 'minus',
  '=': 'equal',
  '\\': 'backslash',
  '[': 'bracketleft',
  ']': 'bracketright',
  "'": 'quote',
  ';': 'semicolon',
  '`': 'backquote',
}

/** True while running on a Mac (used to resolve `mod`). */
export function isMacPlatform(): boolean {
  if (typeof navigator === 'undefined') return false
  return /mac/i.test(navigator.platform || navigator.userAgent)
}

function emptyStroke(): Stroke {
  return { mod: false, ctrl: false, alt: false, shift: false, cmd: false, key: '' }
}

/** Parse one stroke ("mod-shift-t"). Throws on unknown modifiers or keys. */
export function parseStroke(text: string): Stroke {
  const parts = text.trim().toLowerCase().split('-')
  // a trailing "-" key is spelled "minus", so an empty final part is a syntax error
  if (parts.length === 0 || parts.some((p) => p === '')) {
    throw new Error(`invalid stroke: "${text}"`)
  }
  const key = parts[parts.length - 1]
  const mods = parts.slice(0, -1)
  if (!KEY_NAMES.has(key)) throw new Error(`unknown key "${key}" in stroke "${text}"`)
  const stroke = emptyStroke()
  for (const m of mods) {
    if (!(MODIFIERS as readonly string[]).includes(m)) {
      throw new Error(`unknown modifier "${m}" in stroke "${text}"`)
    }
    stroke[m as Modifier] = true
  }
  return { ...stroke, key }
}

/** Parse a full binding ("ctrl-k ctrl-s") into its strokes. */
export function parseKeys(text: string): Stroke[] {
  const parts = text.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) throw new Error('empty keys')
  return parts.map(parseStroke)
}

/** Canonical text for a stroke (modifier order: mod, ctrl, alt, shift, cmd). */
export function formatStroke(s: Stroke): string {
  const mods = MODIFIERS.filter((m) => s[m])
  return [...mods, s.key].join('-')
}

export function formatKeys(chord: Stroke[]): string {
  return chord.map(formatStroke).join(' ')
}

/** Collapse `mod` to a concrete modifier for the running platform. */
export function resolveStroke(s: Stroke, isMac: boolean): MatchStroke {
  return {
    ctrl: s.ctrl || (s.mod && !isMac),
    alt: s.alt,
    shift: s.shift,
    meta: s.cmd || (s.mod && isMac),
    key: s.key,
  }
}

function nameFromKey(raw: string): string | null {
  const k = raw.toLowerCase()
  if (KEY_ALIASES[k]) return KEY_ALIASES[k]
  if (KEY_NAMES.has(k)) return k
  return null
}

/** The physical name of a letter, digit or function key; null for any other. */
function stableNameFromCode(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase()
  if (/^Digit[0-9]$/.test(code)) return code.slice(5)
  if (/^F([1-9]|1[0-2])$/.test(code)) return code.toLowerCase()
  return null
}

function nameFromCode(code: string): string | null {
  const stable = stableNameFromCode(code)
  if (stable) return stable
  const named = code.toLowerCase()
  if (KEY_ALIASES[named]) return KEY_ALIASES[named]
  if (KEY_NAMES.has(named)) return named
  return null
}

const MODIFIER_KEYS = new Set(['shift', 'control', 'alt', 'meta', 'altgraph', 'capslock'])

/**
 * Candidate matches for a keypress: the layout-produced key, plus the physical
 * name of a letter, digit or function key. Letters then behave as labelled
 * (QWERTZ "z" is z) and digits stay stable under Shift. A punctuation key's
 * physical name is used only when the typed key has none: on a German keyboard
 * the US "/" key types "-", and Ctrl+- must stay the browser's zoom-out.
 */
export function eventCandidates(e: KeyboardEvent): MatchStroke[] {
  if (MODIFIER_KEYS.has(e.key.toLowerCase())) return []
  const names = new Set<string>()
  const fromKey = nameFromKey(e.key)
  if (fromKey) names.add(fromKey)
  const fromCode = fromKey ? stableNameFromCode(e.code) : nameFromCode(e.code)
  if (fromCode) names.add(fromCode)
  return [...names].map((key) => ({
    ctrl: e.ctrlKey,
    alt: e.altKey,
    shift: e.shiftKey,
    meta: e.metaKey,
    key,
  }))
}

/** True when the stroke matches the keypress on this platform. */
export function matchStroke(s: Stroke, candidates: MatchStroke[], isMac: boolean): boolean {
  const want = resolveStroke(s, isMac)
  return candidates.some(
    (c) =>
      c.ctrl === want.ctrl &&
      c.alt === want.alt &&
      c.shift === want.shift &&
      c.meta === want.meta &&
      c.key === want.key,
  )
}

/** Build a writable stroke from a keypress (the Settings recorder). */
export function strokeFromEvent(e: KeyboardEvent, isMac: boolean): Stroke | null {
  const candidates = eventCandidates(e)
  if (candidates.length === 0) return null
  const modPressed = isMac ? e.metaKey : e.ctrlKey
  return {
    mod: modPressed,
    ctrl: e.ctrlKey && !(modPressed && !isMac),
    alt: e.altKey,
    shift: e.shiftKey,
    cmd: e.metaKey && !(modPressed && isMac),
    key: candidates[0].key,
  }
}

/** True when the stroke carries any modifier (drives the editing-suppression rule). */
export function hasModifier(s: Stroke): boolean {
  return s.mod || s.ctrl || s.alt || s.shift || s.cmd
}
