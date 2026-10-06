import { computed, onBeforeUnmount, onMounted, ref, toValue, type MaybeRefOrGetter } from 'vue'
import { onBeforeRouteLeave, onBeforeRouteUpdate } from 'vue-router'
import { isTauri } from '@/storage'

/**
 * Holds a navigation away from a page with unsaved changes until the user
 * answers. The page shows the question while `asking` is true and answers with
 * `stay()` or `leave()`; `release()` lets the next navigation through without
 * asking, for a page that leaves on purpose right after saving.
 */
export function useLeaveGuard(dirty: MaybeRefOrGetter<boolean>) {
  const pending = ref<((leave: boolean) => void) | null>(null)
  let released = false

  function guard(): true | Promise<boolean> {
    if (released || !toValue(dirty)) return true
    // A second navigation while the first is still asked about answers the
    // first with "stay": only the latest one can go ahead.
    pending.value?.(false)
    return new Promise<boolean>((resolve) => {
      pending.value = resolve
    })
  }
  onBeforeRouteLeave(guard)
  // A param-only change (`/client/a/edit` -> `/client/b/edit`) reuses the page,
  // so it is an update, not a leave — and it drops the form just the same.
  onBeforeRouteUpdate(guard)

  // Closing the browser tab. Not on the desktop app: there the webview's
  // close would be held with no dialog the user could answer.
  function onBeforeUnload(event: BeforeUnloadEvent) {
    if (released || !toValue(dirty)) return
    event.preventDefault()
  }
  if (!isTauri()) {
    onMounted(() => window.addEventListener('beforeunload', onBeforeUnload))
    onBeforeUnmount(() => window.removeEventListener('beforeunload', onBeforeUnload))
  }

  function answer(leave: boolean) {
    pending.value?.(leave)
    pending.value = null
  }

  return {
    asking: computed(() => pending.value !== null),
    stay: () => answer(false),
    leave: () => answer(true),
    release: () => {
      released = true
    },
  }
}
