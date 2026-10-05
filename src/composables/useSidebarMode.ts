import { computed } from 'vue'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { useIsPhone } from '@/composables/useIsPhone'

/**
 * How the sidebar behaves on this screen. Wide: a column, collapsible to
 * icons (a saved setting). Phone: a slide-in panel, always at full width, and
 * open only while `ui.drawerOpen` — the collapsed setting does not apply.
 */
export function useSidebarMode() {
  const settings = useSettingsStore()
  const ui = useUiStore()
  const isPhone = useIsPhone()

  /** Icons only. Never on a phone, where the panel has room for names. */
  const collapsed = computed(() => !isPhone.value && settings.sidebarCollapsed)

  /** The status bar's and title bar's sidebar button. */
  function toggle(): void {
    if (isPhone.value) {
      if (ui.drawerOpen) ui.closeDrawer()
      else ui.openDrawer()
    } else {
      settings.sidebarCollapsed = !settings.sidebarCollapsed
    }
  }

  return { isPhone, collapsed, toggle }
}
