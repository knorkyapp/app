import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'

/**
 * The side panel that is open (`?panel=`), and opening or closing one. Shared
 * by the right rail's buttons and the phone's "more" menu.
 */
export function usePanelToggle() {
  const route = useRoute()
  const router = useRouter()

  const openPanel = computed(() => route.query.panel)

  // same-path navigation: the guard deliberately leaves these alone, which is
  // what lets a panel be closed at all
  function toggle(id: string): void {
    void router.replace({
      path: route.path,
      query: { ...route.query, panel: openPanel.value === id ? undefined : id },
    })
  }

  return { openPanel, toggle }
}
