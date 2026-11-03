import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import SyncModeSwitch from './SyncModeSwitch.vue'
import { mountAttached, settle } from '@/components/ui/dialogTesting'
import { press } from '@/components/ui/menuTesting'

enableAutoUnmount(afterEach)

function mountSwitch() {
  const settings = useSettingsStore()
  settings.syncExpertUnlocked = true
  settings.syncExpertMode = false
  return { settings, w: mountAttached(SyncModeSwitch) }
}

describe('SyncModeSwitch', () => {
  beforeEach(() => setActivePinia(createPinia()))

  it('is hidden until expert mode is unlocked', () => {
    const settings = useSettingsStore()
    settings.syncExpertUnlocked = false
    settings.syncExpertMode = false
    expect(mountAttached(SyncModeSwitch).find('[data-test="sync-panel-expert"]').exists()).toBe(
      false,
    )
  })

  it('is a labelled group of toggle buttons, the current mode checked', () => {
    const { w } = mountSwitch()
    expect(w.get('[role="group"]').attributes('aria-label')).toBeTruthy()
    expect(w.get('[data-test="sync-panel-overview"]').attributes('aria-pressed')).toBe('true')
    expect(w.get('[data-test="sync-panel-expert"]').attributes('aria-pressed')).toBe('false')
  })

  it('switches mode by click, both ways', async () => {
    const { w, settings } = mountSwitch()
    await w.get('[data-test="sync-panel-expert"]').trigger('click')
    expect(settings.syncExpertMode).toBe(true)
    await w.get('[data-test="sync-panel-overview"]').trigger('click')
    expect(settings.syncExpertMode).toBe(false)
  })

  it('moves the focus with the arrow keys', async () => {
    const { w } = mountSwitch()
    await settle() // Reka attaches its key listeners after the first render
    const overview = w.get('[data-test="sync-panel-overview"]').element as HTMLElement
    overview.focus()
    press('ArrowRight')
    await settle()
    expect(document.activeElement).toBe(w.get('[data-test="sync-panel-expert"]').element)
  })

  it('does not let the current mode be switched off', async () => {
    const { w, settings } = mountSwitch()
    await w.get('[data-test="sync-panel-expert"]').trigger('click')
    await w.get('[data-test="sync-panel-expert"]').trigger('click')
    expect(settings.syncExpertMode).toBe(true)
    expect(w.get('[data-test="sync-panel-expert"]').attributes('aria-pressed')).toBe('true')
  })
})
