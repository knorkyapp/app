import { computed, ref, watch, type Ref } from 'vue'

/** The id of the palette's `n`th option, which the field names as active. */
export const paletteOptionId = (n: number) => `palette-opt-${n}`

/**
 * The palette's active option, moved by keys pressed in the field. The focus
 * stays in the field; the option is only named through aria-activedescendant.
 * ArrowDown/ArrowUp step and wrap round; Ctrl+Home/Ctrl+End jump to the ends
 * (alone, Home and End move the caret in the field). Every new query starts
 * again at the first option.
 */
export function usePaletteCursor(count: Ref<number>, query: Ref<string>) {
  const raw = ref(0)
  watch(query, () => {
    raw.value = 0
  })

  // the list can shrink under the cursor (an answer arriving late): stay inside it
  const active = computed(() => (count.value === 0 ? -1 : Math.min(raw.value, count.value - 1)))

  function move(to: number) {
    const n = count.value
    if (n === 0) return
    raw.value = ((to % n) + n) % n
    document.getElementById(paletteOptionId(raw.value))?.scrollIntoView?.({ block: 'nearest' })
  }

  /** Handle a navigation key; true when it was one, so the caller stops it. */
  function onKey(e: KeyboardEvent): boolean {
    const jump = e.ctrlKey || e.metaKey
    switch (e.key) {
      case 'ArrowDown':
        move(active.value + 1)
        return true
      case 'ArrowUp':
        move(active.value - 1)
        return true
      case 'Home':
        if (!jump) return false
        move(0)
        return true
      case 'End':
        if (!jump) return false
        move(count.value - 1)
        return true
      default:
        return false
    }
  }

  return { active, onKey }
}
