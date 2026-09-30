import { computed, watch } from 'vue'
import { isTauri } from '@/storage'
import { useTimerStore } from '@/stores/timer'
import { useSettingsStore } from '@/stores/settings'
import { renderBadge } from '@/utils/runningBadge'

/**
 * Desktop-only: reflect the running timer on the taskbar overlay icon and the
 * system-tray icon as a pause badge in the user's chosen color. No-op on web.
 */
export function useTrayIndicator(): void {
  const timer = useTimerStore()
  const settings = useSettingsStore()

  const running = computed(() => timer.runningEntries.length > 0)

  async function apply(isRunning: boolean, color: string): Promise<void> {
    if (!isTauri()) return
    const { invoke } = await import('@tauri-apps/api/core')
    const badge = isRunning ? renderBadge({ color, glyph: 'pause' }) : null
    const payload = badge ? { rgba: badge.rgba, size: badge.size } : { rgba: null, size: 0 }
    invoke('set_overlay_badge', payload).catch(() => {})
    invoke('set_tray_running', payload).catch(() => {})
  }

  // re-render when the timer flips or the chosen indicator color changes
  watch(
    [running, () => settings.indicatorColor],
    ([isRunning, color]) => void apply(isRunning, color),
    { immediate: true },
  )
}
