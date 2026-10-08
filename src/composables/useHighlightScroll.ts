import { watch } from 'vue'
import { useViewStore } from '@/stores/view'

/**
 * When navigated to the tasks page from the running-task popup, scroll the
 * task into view and let its card flash; clear the flag once done.
 */
export function useHighlightScroll() {
  const view = useViewStore()
  watch(
    () => view.highlightTaskId,
    (id) => {
      if (!id) return
      let tries = 0
      const find = () => {
        const el = document.querySelector(`[data-task-id="${id}"]`)
        if (el) {
          // if the task sits in the collapsed "done" section, open it first
          const details = el.closest('details')
          if (details && !details.open) details.open = true
          el.scrollIntoView({ block: 'center', behavior: 'smooth' })
          // start the clear only once the card is actually on screen (data may load
          // slowly), so the highlight is always visible for a moment
          window.setTimeout(() => {
            if (view.highlightTaskId === id) view.highlightTask(null)
          }, 2200)
          return
        }
        if (tries++ < 120) requestAnimationFrame(find) // wait ~2s for the list to render
      }
      requestAnimationFrame(find)
    },
    { immediate: true },
  )
}
