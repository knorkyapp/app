import { ref, onUnmounted } from 'vue'

/**
 * Copy text to the clipboard with a brief "copied" confirmation flag that
 * auto-resets after `durationMs` (rAF-driven, no setTimeout — per app convention).
 * Silently no-ops when the clipboard API is unavailable.
 */
export function useCopyFeedback(durationMs = 1200) {
  const copied = ref(false)
  let raf = 0
  let clearAt = 0

  function tick() {
    if (Date.now() >= clearAt) {
      copied.value = false
      raf = 0
      return
    }
    raf = requestAnimationFrame(tick)
  }

  async function copy(text: string): Promise<void> {
    try {
      await navigator.clipboard?.writeText(text)
      copied.value = true
      clearAt = Date.now() + durationMs
      if (raf === 0) raf = requestAnimationFrame(tick)
    } catch {
      // clipboard unavailable (e.g. denied permission) — silently ignore
    }
  }

  onUnmounted(() => {
    if (raf !== 0) cancelAnimationFrame(raf)
  })

  return { copied, copy }
}
