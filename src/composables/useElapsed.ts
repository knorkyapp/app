import { onUnmounted, ref, watch, type Ref } from 'vue'
import { calcElapsedMs } from '@/utils/duration'
import { clockNow } from '@/utils/clock'

/**
 * Reactive elapsed milliseconds driven by requestAnimationFrame.
 * `startMs` is a getter returning the authoritative start timestamp (ms) or null.
 * Elapsed is always recomputed as `now - start` — never accumulated — so it is
 * drift-free and self-corrects after the tab is hidden (rAF pauses while hidden).
 */
export function useElapsed(startMs: () => number | null): { elapsedMs: Ref<number> } {
  const elapsedMs = ref(0)
  let rafId = 0

  function recompute(): void {
    const start = startMs()
    elapsedMs.value = start == null ? 0 : calcElapsedMs(start, clockNow())
  }

  function frame(): void {
    const start = startMs()
    if (start == null) {
      rafId = 0
      elapsedMs.value = 0
      return
    }
    elapsedMs.value = calcElapsedMs(start, clockNow())
    rafId = requestAnimationFrame(frame)
  }

  function startLoop(): void {
    if (!rafId) rafId = requestAnimationFrame(frame)
  }

  function stopLoop(): void {
    if (rafId) {
      cancelAnimationFrame(rafId)
      rafId = 0
    }
  }

  function onVisibility(): void {
    if (document.visibilityState === 'visible') recompute()
  }

  watch(
    startMs,
    (start) => {
      recompute()
      if (start == null) stopLoop()
      else startLoop()
    },
    { immediate: true },
  )

  document.addEventListener('visibilitychange', onVisibility)

  onUnmounted(() => {
    stopLoop()
    document.removeEventListener('visibilitychange', onVisibility)
  })

  return { elapsedMs }
}
