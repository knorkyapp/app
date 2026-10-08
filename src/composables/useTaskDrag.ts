import { ref } from 'vue'
import { useTasksStore } from '@/stores/tasks'
import { useViewStore } from '@/stores/view'
import type { Task } from '@/domain/types'

export type DropZone = 'before' | 'after' | 'group'

/**
 * Drag-and-drop within the task tree: the outer thirds of a card mean "order
 * me next to the target", the middle band means "nest me under it" — that one
 * gesture set covers reordering, forming/extending a group, and leaving one.
 */
export function useTaskDrag() {
  const tasks = useTasksStore()
  const view = useViewStore()
  const draggingId = ref<string | null>(null)
  const dragOverId = ref<string | null>(null)
  const dragZone = ref<DropZone>('before')

  function dragStart(e: DragEvent, t: Task) {
    draggingId.value = t.id
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move'
      // Required: without setData the `drop` event never fires in Chromium/WebView2.
      e.dataTransfer.setData('text/plain', t.id)
    }
  }
  function zoneAt(e: DragEvent): DropZone {
    const el = e.currentTarget as HTMLElement | null
    const rect = el?.getBoundingClientRect()
    const h = rect?.height || 1 // jsdom measures 0 — keep the math defined there too
    const ratio = ((e.clientY ?? 0) - (rect?.top ?? 0)) / h
    if (ratio <= 1 / 3) return 'before'
    if (ratio >= 2 / 3) return 'after'
    return 'group'
  }
  function dragOver(e: DragEvent, t: Task) {
    if (!draggingId.value || draggingId.value === t.id) return
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
    dragOverId.value = t.id
    dragZone.value = zoneAt(e)
  }
  function dragEnd() {
    draggingId.value = null
    dragOverId.value = null
    dragZone.value = 'before'
  }
  async function drop(target: Task) {
    const dragId = draggingId.value
    const zone = dragZone.value
    dragEnd()
    if (!dragId || dragId === target.id) return
    await tasks.move(dragId, target.id, zone)
    // dropping into a folded group must not read as a lost task — open it up
    if (zone === 'group') view.expandGroup(target.parentId ?? target.id)
  }

  return { draggingId, dragOverId, dragZone, dragStart, dragOver, dragEnd, drop }
}
