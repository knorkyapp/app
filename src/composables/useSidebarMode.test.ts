import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import { useUiStore } from '@/stores/ui'
import { __resetIsPhone, useIsPhone, PHONE_MAX_WIDTH } from './useIsPhone'
import { useSidebarMode } from './useSidebarMode'

/** A matchMedia whose answer the test sets, and can change later. */
function fakeScreen(phone: boolean) {
  const listeners: Array<(e: { matches: boolean }) => void> = []
  const media = {
    matches: phone,
    addEventListener: (_: string, fn: (e: { matches: boolean }) => void) => listeners.push(fn),
  }
  // Other questions (the settings store asks about dark mode) get a plain "no".
  const other = { matches: false, addEventListener: () => {}, removeEventListener: () => {} }
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => (query === `(max-width: ${PHONE_MAX_WIDTH}px)` ? media : other)),
  )
  return {
    set(next: boolean) {
      media.matches = next
      listeners.forEach((fn) => fn({ matches: next }))
    },
  }
}

describe('useSidebarMode', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __resetIsPhone()
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    __resetIsPhone()
  })

  it('on a wide screen, toggles the saved collapsed setting', () => {
    fakeScreen(false)
    const mode = useSidebarMode()

    mode.toggle()

    expect(useSettingsStore().sidebarCollapsed).toBe(true)
    expect(mode.collapsed.value).toBe(true)
    expect(useUiStore().drawerOpen).toBe(false)
  })

  it('on a phone, opens and closes the slide-in panel instead', () => {
    fakeScreen(true)
    const mode = useSidebarMode()

    mode.toggle()
    expect(useUiStore().drawerOpen).toBe(true)
    expect(useSettingsStore().sidebarCollapsed).toBe(false)

    mode.toggle()
    expect(useUiStore().drawerOpen).toBe(false)
  })

  /** The panel has room for names, whatever the desktop setting says. */
  it('is never collapsed on a phone', () => {
    fakeScreen(true)
    useSettingsStore().sidebarCollapsed = true

    expect(useSidebarMode().collapsed.value).toBe(false)
  })

  it('follows the screen when it changes size', () => {
    const screen = fakeScreen(false)
    const isPhone = useIsPhone()
    expect(isPhone.value).toBe(false)

    screen.set(true)

    expect(isPhone.value).toBe(true)
  })
})
