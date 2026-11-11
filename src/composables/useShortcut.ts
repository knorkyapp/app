import { computed, type ComputedRef } from 'vue'
import { useKeymapStore } from '@/stores/keymap'
import { ariaKeyShortcut, formatBindingText } from '@/keymap/format'
import { liveKeysFor } from '@/keymap/resolve'
import { isMacPlatform } from '@/keymap/stroke'

/**
 * The shortcut a command answers to now, for the button that does the same:
 * `text` for the tooltip, `aria` for `aria-keyshortcuts` (undefined for a
 * chord or no binding, so the attribute is left off).
 */
export function useShortcut(commandId: string): {
  text: ComputedRef<string | null>
  aria: ComputedRef<string | undefined>
} {
  const keymap = useKeymapStore()
  const isMac = isMacPlatform()
  const keys = computed(() => liveKeysFor(keymap.bindings, commandId))
  return {
    text: computed(() => (keys.value ? formatBindingText(keys.value, isMac) : null)),
    aria: computed(() =>
      keys.value ? (ariaKeyShortcut(keys.value, isMac) ?? undefined) : undefined,
    ),
  }
}
