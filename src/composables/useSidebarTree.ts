import { computed, ref } from 'vue'
import { useClientsStore } from '@/stores/clients'
import { useProjectsStore } from '@/stores/projects'
import { useSettingsStore } from '@/stores/settings'
import { useWorkspacesStore } from '@/stores/workspaces'
import type { Client, Workspace } from '@/domain/types'

/** Moves `dragId` to `targetId`'s place in `ids`; null when either is missing. */
function moved(ids: string[], dragId: string, targetId: string): string[] | null {
  const from = ids.indexOf(dragId)
  const to = ids.indexOf(targetId)
  if (from < 0 || to < 0) return null
  const next = [...ids]
  next.splice(to, 0, next.splice(from, 1)[0])
  return next
}

/**
 * Persists the full order: the reordered visible ids first, then any ids not
 * currently shown (other workspaces, or hidden while archived), keeping their
 * prior order.
 */
function fullOrder(visible: string[], saved: string[]): string[] {
  const shown = new Set(visible)
  return [...visible, ...saved.filter((id) => !shown.has(id))]
}

/** Saved manual order; unknown ids (newly created) sort last, keeping creation order. */
function orderIndex(order: string[], id: string): number {
  const i = order.indexOf(id)
  return i === -1 ? Number.MAX_SAFE_INTEGER : i
}

/**
 * The sidebar's tree — workspaces, each listing its clients and loose
 * projects — in the user's saved order, with drag-and-drop to change it.
 * Made once per sidebar and shared by its sections, since a drag starts in
 * one section and is checked against another.
 */
export function useSidebarTree() {
  const settings = useSettingsStore()
  const clients = useClientsStore()
  const projects = useProjectsStore()
  const ws = useWorkspacesStore()

  // Archived clients stay below active ones regardless of the saved order.
  const sidebarClients = computed(() => {
    const base = settings.showArchivedClients ? clients.allItems : clients.items
    return base.slice().sort((a, b) => {
      if (Number(a.archived) !== Number(b.archived)) return Number(a.archived) - Number(b.archived)
      return orderIndex(settings.clientOrder, a.id) - orderIndex(settings.clientOrder, b.id)
    })
  })

  // An archived workspace is still rendered while it has a visible client, so
  // archiving a workspace never hides that client.
  const workspaces = computed(() =>
    ws.allItems
      .filter((w) => !w.archived || sidebarClients.value.some((c) => c.workspaceId === w.id))
      .slice()
      .sort(
        (a, b) =>
          orderIndex(settings.workspaceOrder, a.id) - orderIndex(settings.workspaceOrder, b.id),
      ),
  )

  const clientsIn = (wsId: string) => sidebarClients.value.filter((c) => c.workspaceId === wsId)
  const looseProjectsIn = (wsId: string) =>
    projects.items.filter((p) => p.clientId === null && p.workspaceId === wsId)

  const isCollapsed = (id: string) => settings.collapsedWorkspaceIds.includes(id)
  function toggleCollapsed(id: string): void {
    const set = new Set(settings.collapsedWorkspaceIds)
    if (set.has(id)) set.delete(id)
    else set.add(id)
    settings.collapsedWorkspaceIds = [...set]
  }

  const draggingClientId = ref<string | null>(null)
  const dragOverClientId = ref<string | null>(null)
  const draggingWorkspaceId = ref<string | null>(null)
  const dragOverWorkspaceId = ref<string | null>(null)

  function startDrag(e: DragEvent, id: string): void {
    if (!e.dataTransfer) return
    e.dataTransfer.effectAllowed = 'move'
    // Required: without setData the `drop` event never fires in Chromium/WebView2.
    e.dataTransfer.setData('text/plain', id)
  }

  function onClientDragStart(e: DragEvent, c: Client): void {
    draggingClientId.value = c.id
    startDrag(e, c.id)
  }
  function onClientDragOver(e: DragEvent, c: Client): void {
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
    if (!draggingClientId.value || draggingClientId.value === c.id) return
    // Mirror the drop rule: only paint the insertion indicator when the hovered
    // client is in the same workspace as the dragged one — a cross-workspace
    // target is a no-op on drop, so it shouldn't look droppable either.
    const dragged = clients.lookup.get(draggingClientId.value)
    if (dragged && dragged.workspaceId !== c.workspaceId) return
    dragOverClientId.value = c.id
  }
  function onClientDragEnd(): void {
    draggingClientId.value = null
    dragOverClientId.value = null
  }
  function onClientDrop(target: Client): void {
    const dragId = draggingClientId.value
    onClientDragEnd()
    if (!dragId || dragId === target.id) return
    // Client reorder is scoped to a single workspace — a drop from a different
    // workspace's list is a no-op rather than merging the two groups.
    const dragged = clients.lookup.get(dragId)
    if (dragged && dragged.workspaceId !== target.workspaceId) return
    const ids = moved(
      clientsIn(target.workspaceId).map((c) => c.id),
      dragId,
      target.id,
    )
    if (ids) settings.clientOrder = fullOrder(ids, settings.clientOrder)
  }

  function onWorkspaceDragStart(e: DragEvent, w: Workspace): void {
    draggingWorkspaceId.value = w.id
    startDrag(e, w.id)
  }
  function onWorkspaceDragOver(e: DragEvent, w: Workspace): void {
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
    if (draggingWorkspaceId.value && draggingWorkspaceId.value !== w.id)
      dragOverWorkspaceId.value = w.id
  }
  function onWorkspaceDragEnd(): void {
    draggingWorkspaceId.value = null
    dragOverWorkspaceId.value = null
  }
  function onWorkspaceDrop(target: Workspace): void {
    const dragId = draggingWorkspaceId.value
    onWorkspaceDragEnd()
    if (!dragId || dragId === target.id) return
    const ids = moved(
      workspaces.value.map((w) => w.id),
      dragId,
      target.id,
    )
    if (ids) settings.workspaceOrder = fullOrder(ids, settings.workspaceOrder)
  }

  /** Moves a workspace one place up (-1) or down (1): the keyboard way to reorder. */
  function moveWorkspace(id: string, step: -1 | 1): void {
    const ids = workspaces.value.map((w) => w.id)
    const target = ids[ids.indexOf(id) + step]
    const next = target ? moved(ids, id, target) : null
    if (next) settings.workspaceOrder = fullOrder(next, settings.workspaceOrder)
  }

  return {
    moveWorkspace,
    workspaces,
    clientsIn,
    looseProjectsIn,
    isCollapsed,
    toggleCollapsed,
    draggingClientId,
    dragOverClientId,
    draggingWorkspaceId,
    dragOverWorkspaceId,
    onClientDragStart,
    onClientDragOver,
    onClientDragEnd,
    onClientDrop,
    onWorkspaceDragStart,
    onWorkspaceDragOver,
    onWorkspaceDragEnd,
    onWorkspaceDrop,
  }
}

export type SidebarTree = ReturnType<typeof useSidebarTree>
