import type { ResolvedBinding } from './resolve'
import { parseKeys, type Stroke } from './stroke'

/** The slice of the Tauri plugin we use, so tests can pass a fake. */
export interface GlobalShortcutApi {
  register(accelerator: string, handler: () => void): Promise<void>
  unregisterAll(): Promise<void>
}

export interface GlobalShortcutError {
  keys: string
  message: string
}

const NAMED_ACCELERATOR: Record<string, string> = {
  pageup: 'PageUp',
  pagedown: 'PageDown',
  escape: 'Escape',
  enter: 'Enter',
  tab: 'Tab',
  space: 'Space',
  backspace: 'Backspace',
  delete: 'Delete',
  home: 'Home',
  end: 'End',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  comma: 'Comma',
  period: 'Period',
  slash: 'Slash',
  minus: 'Minus',
  equal: 'Equal',
  backslash: 'Backslash',
  bracketleft: 'BracketLeft',
  bracketright: 'BracketRight',
  quote: 'Quote',
  semicolon: 'Semicolon',
  backquote: 'Backquote',
}

function keyToken(key: string): string {
  if (NAMED_ACCELERATOR[key]) return NAMED_ACCELERATOR[key]
  if (/^f([1-9]|1[0-2])$/.test(key)) return key.toUpperCase()
  return key.toUpperCase()
}

function strokeToAccelerator(s: Stroke): string {
  const parts: string[] = []
  if (s.mod) parts.push('CommandOrControl')
  if (s.ctrl) parts.push('Control')
  if (s.alt) parts.push('Alt')
  if (s.shift) parts.push('Shift')
  if (s.cmd) parts.push('Command')
  return [...parts, keyToken(s.key)].join('+')
}

/** Translate a binding into a Tauri accelerator. Chords are not registrable. */
export function toAccelerator(keys: string): string {
  const chord = parseKeys(keys)
  if (chord.length > 1) throw new Error('a global binding cannot be a chord')
  return strokeToAccelerator(chord[0])
}

/**
 * Re-register every `global: true` binding with the OS. A refused registration
 * (another app owns the shortcut) is reported, never thrown.
 */
export async function syncGlobalShortcuts(
  bindings: ResolvedBinding[],
  run: (commandId: string) => void,
  api: GlobalShortcutApi,
): Promise<GlobalShortcutError[]> {
  await api.unregisterAll()
  const errors: GlobalShortcutError[] = []
  for (const binding of bindings.filter((b) => b.global)) {
    try {
      await api.register(toAccelerator(binding.keys), () => run(binding.command))
    } catch (e) {
      // the Tauri plugin rejects with a plain string from Rust, not an Error
      errors.push({ keys: binding.keys, message: e instanceof Error ? e.message : String(e) })
    }
  }
  return errors
}

/** The real plugin, loaded lazily so the web build never imports it. */
export async function tauriGlobalShortcutApi(): Promise<GlobalShortcutApi> {
  const plugin = await import('@tauri-apps/plugin-global-shortcut')
  return {
    register: (accelerator, handler) =>
      plugin.register(accelerator, (event) => {
        // The plugin fires on both key-down and key-up; only react to the press,
        // otherwise every global shortcut runs its command twice.
        if (event.state === 'Pressed') handler()
      }),
    unregisterAll: () => plugin.unregisterAll(),
  }
}
