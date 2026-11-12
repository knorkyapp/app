// @vitest-environment node
import { describe, it, expect, beforeEach } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useKeymapStore } from '@/stores/keymap'
import { useShortcut } from './useShortcut'

const KNOWN = {
  commands: new Set(['timer.toggle']),
  globalCapable: new Set(['timer.toggle']),
}

beforeEach(() => setActivePinia(createPinia()))

describe('useShortcut', () => {
  it('use_shortcut_shows_the_default_binding', () => {
    const s = useShortcut('timer.toggle')
    expect(s.text.value).toBe('Ctrl+Alt+T')
    expect(s.aria.value).toBe('Control+Alt+T')
  })

  it('use_shortcut_follows_a_user_rebinding', () => {
    const s = useShortcut('timer.toggle')
    useKeymapStore().applyText(
      JSON.stringify([{ keys: 'mod-shift-f9', command: 'timer.toggle' }]),
      KNOWN,
    )
    expect(s.text.value).toBe('Ctrl+Shift+F9')
    expect(s.aria.value).toBe('Control+Shift+F9')
  })

  it('use_shortcut_leaves_aria_off_for_a_chord_and_for_no_binding', () => {
    const s = useShortcut('timer.toggle')
    useKeymapStore().applyText(
      JSON.stringify([{ keys: 'ctrl-k ctrl-t', command: 'timer.toggle' }]),
      KNOWN,
    )
    expect(s.text.value).toBe('Ctrl+K Ctrl+T')
    expect(s.aria.value).toBeUndefined()
    const none = useShortcut('no.such.command')
    expect(none.text.value).toBeNull()
    expect(none.aria.value).toBeUndefined()
  })
})
