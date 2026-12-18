import { computed, ref, type Ref } from 'vue'
import { lineAsTask } from '@/notes/noteLine'

/**
 * The to-do title of the line a textarea's caret is in. A caret is not
 * reactive, so `track` reads it again whenever it may have moved (a key, a
 * click, focus); `line` is empty for a line without words.
 */
export function useCaretLine(area: Ref<HTMLTextAreaElement | null>, text: () => string) {
  const caret = ref(0)
  function track(): void {
    caret.value = area.value?.selectionStart ?? 0
  }
  const line = computed(() => lineAsTask(text(), caret.value))
  return { line, track }
}
