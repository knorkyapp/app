import { computed } from 'vue'
import {
  SIDEBAR_COLLAPSED_WIDTH,
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  useSettingsStore,
} from '@/stores/settings'
import { useResizeHandle } from '@/composables/useResizeHandle'
import { useSidebarMode } from '@/composables/useSidebarMode'

/**
 * The sidebar's width: dragged on its right seam while expanded, a fixed icon
 * column while collapsed. Same gesture as the right panel (useResizeHandle),
 * mirrored: the handle is on the sidebar's right edge, so dragging right
 * widens it. On a phone it takes no width at all: it slides in over the
 * content instead.
 */
export function useSidebarWidth() {
  const settings = useSettingsStore()
  const mode = useSidebarMode()
  const drag = useResizeHandle({
    width: () => settings.sidebarWidth,
    clamp: (next) => Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, next)),
    commit: (next) => (settings.sidebarWidth = next),
    direction: 1,
  })
  const width = computed(() => {
    if (mode.isPhone.value) return 0
    if (mode.collapsed.value) return SIDEBAR_COLLAPSED_WIDTH
    return Math.round(drag.dragWidth.value ?? settings.sidebarWidth)
  })
  return { width, drag }
}

export type SidebarDrag = ReturnType<typeof useSidebarWidth>['drag']
