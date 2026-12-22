import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { useSettingsStore } from './settings'
import { i18n } from '@/i18n'
import { settingKey } from '@/config/app'
import { BOOT_THEME_KEY } from '@/styles/bootTheme'
import bootScript from '@/styles/boot-theme.js?raw'

const loadFont = vi.fn<(id: string) => Promise<void>>(() => Promise.resolve())
vi.mock('@/styles/fontLoader', async (orig) => ({
  ...(await orig<typeof import('@/styles/fontLoader')>()),
  loadFont: (id: string) => loadFont(id),
}))

describe('settingsStore', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    i18n.global.locale.value = 'en'
    document.documentElement.removeAttribute('data-theme')
    document.documentElement.removeAttribute('data-accent')
    document.documentElement.removeAttribute('style')
  })

  afterEach(() => vi.unstubAllGlobals())

  it('defaults idle threshold to 5 and dateFormat to automatic', () => {
    const s = useSettingsStore()
    expect(s.idleThresholdMinutes).toBe(5)
    expect(s.dateFormat).toBe('auto')
  })

  it('load() reads previously stored values', async () => {
    localStorage.setItem(settingKey('idleThresholdMinutes'), '15')
    localStorage.setItem(settingKey('dateFormat'), '"eu"')
    const s = useSettingsStore()
    await s.load()
    expect(s.idleThresholdMinutes).toBe(15)
    expect(s.dateFormat).toBe('eu')
  })

  it('persists changes through the seam after load', async () => {
    const s = useSettingsStore()
    await s.load()

    s.idleThresholdMinutes = 12
    s.dateFormat = 'us'
    await flushPromises()

    expect(localStorage.getItem(settingKey('idleThresholdMinutes'))).toBe('12')
    expect(localStorage.getItem(settingKey('dateFormat'))).toBe('"us"')
  })

  it("keeps the sound mute in this device's own settings, off until switched", async () => {
    const s = useSettingsStore()
    await s.load()
    expect(s.soundsMuted).toBe(false)
    s.soundsMuted = true
    await flushPromises()
    expect(localStorage.getItem(settingKey('soundsMuted'))).toBe('true')

    setActivePinia(createPinia())
    const again = useSettingsStore()
    await again.load()
    expect(again.soundsMuted).toBe(true)
  })

  // the desktop reads this key itself when the window closes (tray.rs)
  it('keeps running in the tray unless switched off, and remembers that', async () => {
    const s = useSettingsStore()
    await s.load()
    expect(s.closeToTray).toBe(true)
    s.closeToTray = false
    await flushPromises()
    expect(localStorage.getItem(settingKey('closeToTray'))).toBe('false')

    setActivePinia(createPinia())
    const again = useSettingsStore()
    await again.load()
    expect(again.closeToTray).toBe(false)
  })

  it('does not persist before load (avoids overwriting stored values with defaults)', async () => {
    const s = useSettingsStore()
    s.idleThresholdMinutes = 9
    await flushPromises()
    expect(localStorage.getItem(settingKey('idleThresholdMinutes'))).toBeNull()
  })

  it('syncs i18n and persists the locale on change', async () => {
    const s = useSettingsStore()
    await s.load()

    s.locale = 'de'
    await flushPromises()

    expect(i18n.global.locale.value).toBe('de')
    expect(localStorage.getItem(settingKey('locale'))).toBe('"de"')
  })

  it('load() applies a stored locale', async () => {
    localStorage.setItem(settingKey('locale'), '"de"')
    const s = useSettingsStore()
    await s.load()
    expect(s.locale).toBe('de')
    expect(i18n.global.locale.value).toBe('de')
  })

  it('defaults theme to light/blue, applies to <html> and persists changes', async () => {
    const s = useSettingsStore()
    expect(s.theme).toBe('light')
    expect(s.accent).toBe('blue')
    await s.load()

    s.theme = 'dark'
    s.accent = 'teal'
    await flushPromises()

    expect(document.documentElement.dataset.theme).toBe('dark')
    expect(document.documentElement.dataset.accent).toBe('teal')
    expect(localStorage.getItem(settingKey('theme'))).toBe('"dark"')
    expect(localStorage.getItem(settingKey('accent'))).toBe('"teal"')
  })

  it('load() applies a stored theme/accent (ignoring unknown accents)', async () => {
    localStorage.setItem(settingKey('theme'), '"dark"')
    localStorage.setItem(settingKey('accent'), '"bogus"')
    const s = useSettingsStore()
    await s.load()
    expect(s.theme).toBe('dark')
    expect(s.accent).toBe('blue') // unknown accent ignored -> default
    expect(document.documentElement.dataset.theme).toBe('dark')
  })

  it('resolves system theme from prefers-color-scheme', async () => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockReturnValue({
        matches: true,
        addEventListener: () => {},
        removeEventListener: () => {},
      }),
    )
    const s = useSettingsStore()
    await s.load()
    s.theme = 'system'
    await flushPromises()
    expect(document.documentElement.dataset.theme).toBe('dark') // OS prefers dark
  })

  describe('the theme at the next start (boot-theme.js)', () => {
    /** A fresh page: nothing on <html> until the start script runs. */
    function restart() {
      const el = document.documentElement
      el.removeAttribute('data-theme')
      el.removeAttribute('data-accent')
      el.removeAttribute('style')
      new Function(bootScript)()
      return el
    }

    it('draws the chosen theme and custom accent before the settings load', async () => {
      const s = useSettingsStore()
      await s.load()
      s.theme = 'dark'
      s.accent = 'custom'
      s.customAccent = '#ff0066'
      await flushPromises()

      const el = restart()
      expect(el.dataset.theme).toBe('dark')
      expect(el.dataset.accent).toBe('custom')
      expect(el.style.getPropertyValue('--primary')).toBe('#ff0066')
    })

    it('draws a named theme without an accent', async () => {
      const s = useSettingsStore()
      await s.load()
      s.theme = 'nord'
      await flushPromises()

      const el = restart()
      expect(el.dataset.theme).toBe('nord')
      expect(el.hasAttribute('data-accent')).toBe(false)
    })

    it('resolves "system" from the OS at start', async () => {
      const s = useSettingsStore()
      await s.load()
      s.theme = 'system'
      await flushPromises()
      vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: true }))

      expect(restart().dataset.theme).toBe('dark')
    })

    it('keeps the saved copy while the stored settings are still loading', async () => {
      localStorage.setItem(BOOT_THEME_KEY, JSON.stringify({ theme: 'dracula' }))
      localStorage.setItem(settingKey('theme'), '"dracula"')
      const s = useSettingsStore()
      s.accent = 'teal' // a change before load() must not write the default theme
      await flushPromises()
      expect(restart().dataset.theme).toBe('dracula')
    })

    it('draws nothing (the light default) without a saved copy or with a broken one', () => {
      expect(restart().hasAttribute('data-theme')).toBe(false)
      localStorage.setItem(BOOT_THEME_KEY, '{oops')
      expect(restart().hasAttribute('data-theme')).toBe(false)
    })
  })

  it('applies a named theme palette and drops the accent attribute', async () => {
    const s = useSettingsStore()
    await s.load()

    s.theme = 'catppuccin-mocha'
    await flushPromises()
    expect(document.documentElement.dataset.theme).toBe('catppuccin-mocha')
    expect(document.documentElement.hasAttribute('data-accent')).toBe(false)
    expect(localStorage.getItem(settingKey('theme'))).toBe('"catppuccin-mocha"')

    // back to a base mode -> accent applies again
    s.theme = 'light'
    await flushPromises()
    expect(document.documentElement.dataset.theme).toBe('light')
    expect(document.documentElement.dataset.accent).toBe('blue')
  })

  it('applies a custom accent as an inline --primary and clears it when switching back', async () => {
    const s = useSettingsStore()
    await s.load()

    s.accent = 'custom'
    s.customAccent = '#abcdef'
    await flushPromises()
    expect(document.documentElement.dataset.accent).toBe('custom')
    expect(document.documentElement.style.getPropertyValue('--primary')).toBe('#abcdef')
    expect(localStorage.getItem(settingKey('customAccent'))).toBe('"#abcdef"')

    s.accent = 'teal'
    await flushPromises()
    expect(document.documentElement.style.getPropertyValue('--primary')).toBe('') // inline cleared
  })

  it('defaults the font to Iosevka, applies --font to <html> and persists changes', async () => {
    const s = useSettingsStore()
    expect(s.font).toBe('iosevka')
    await s.load()
    expect(document.documentElement.style.getPropertyValue('--font')).toContain('Iosevka')

    s.font = 'fira-code'
    await flushPromises()
    expect(document.documentElement.style.getPropertyValue('--font')).toContain('Fira Code')
    expect(localStorage.getItem(settingKey('font'))).toBe('"fira-code"')
  })

  it('load() applies a stored font (ignoring unknown values)', async () => {
    localStorage.setItem(settingKey('font'), '"system-sans"')
    const s = useSettingsStore()
    await s.load()
    expect(s.font).toBe('system-sans')
    expect(document.documentElement.style.getPropertyValue('--font')).toContain('system-ui')
  })

  it('loads a font that is not built in when it is chosen, and says when it is ready', async () => {
    loadFont.mockClear()
    let finish = () => {}
    loadFont.mockImplementationOnce(() => new Promise<void>((r) => (finish = r)))
    const s = useSettingsStore()
    await s.load()
    expect(loadFont).not.toHaveBeenCalled()

    s.font = 'fira-code'
    await flushPromises()
    expect(loadFont).toHaveBeenCalledWith('fira-code')
    expect(s.fontStatus).toBe('loading')
    finish()
    await flushPromises()
    expect(s.fontStatus).toBe('ready')
  })

  it('says when a font could not be loaded, and tries again on request', async () => {
    loadFont.mockClear()
    loadFont.mockImplementationOnce(() => Promise.reject(new Error('offline')))
    const s = useSettingsStore()
    await s.load()
    s.font = 'fira-code'
    await flushPromises()
    expect(s.fontStatus).toBe('failed')

    s.retryFont()
    await flushPromises()
    expect(loadFont).toHaveBeenCalledTimes(2)
    expect(s.fontStatus).toBe('ready')
  })

  it('applies an installed font by name', async () => {
    localStorage.setItem(settingKey('font'), '"system:Segoe UI"')
    const s = useSettingsStore()
    await s.load()
    expect(s.font).toBe('system:Segoe UI')
    expect(document.documentElement.style.getPropertyValue('--font')).toMatch(/^'Segoe UI', /)
    expect(s.fontStatus).toBe('ready')
  })

  it('defaults the clock style to seven-segment and persists/reads it', async () => {
    localStorage.setItem(settingKey('clockStyle'), '"plain"')
    const s = useSettingsStore()
    expect(s.clockStyle).toBe('segment') // default before load
    await s.load()
    expect(s.clockStyle).toBe('plain') // applied from storage

    s.clockStyle = 'segment'
    await flushPromises()
    expect(localStorage.getItem(settingKey('clockStyle'))).toBe('"segment"')
  })

  it('ignores an unknown stored clock style', async () => {
    localStorage.setItem(settingKey('clockStyle'), '"bogus"')
    const s = useSettingsStore()
    await s.load()
    expect(s.clockStyle).toBe('segment')
  })

  it('defaults the indicator color and persists/reads a chosen one', async () => {
    localStorage.setItem(settingKey('indicatorColor'), '"#ff8800"')
    const s = useSettingsStore()
    expect(s.indicatorColor).toBe('#2ea043') // default before load
    await s.load()
    expect(s.indicatorColor).toBe('#ff8800') // applied from storage

    s.indicatorColor = '#123456'
    await flushPromises()
    expect(localStorage.getItem(settingKey('indicatorColor'))).toBe('"#123456"')
  })

  it('defaults sidebarCollapsed to false and persists/reads it', async () => {
    localStorage.setItem(settingKey('sidebarCollapsed'), 'true')
    const s = useSettingsStore()
    expect(s.sidebarCollapsed).toBe(false) // default before load
    await s.load()
    expect(s.sidebarCollapsed).toBe(true) // applied from storage

    s.sidebarCollapsed = false
    await flushPromises()
    expect(localStorage.getItem(settingKey('sidebarCollapsed'))).toBe('false')
  })

  it('defaults showArchivedClients to false and persists/reads it', async () => {
    localStorage.setItem(settingKey('showArchivedClients'), 'true')
    const s = useSettingsStore()
    expect(s.showArchivedClients).toBe(false) // default before load
    await s.load()
    expect(s.showArchivedClients).toBe(true) // applied from storage

    s.showArchivedClients = false
    await flushPromises()
    expect(localStorage.getItem(settingKey('showArchivedClients'))).toBe('false')
  })

  // on by default: the badge that replaces the reference says the same thing,
  // and says it somewhere it can be clicked
  it('defaults usage statistics and error reports to off, and persists/reads them', async () => {
    localStorage.setItem(settingKey('sendErrorReports'), 'true')
    const s = useSettingsStore()
    expect(s.sendErrorReports).toBe(false) // default before load
    await s.load()
    expect(s.sendErrorReports).toBe(true) // applied from storage
    expect(s.shareUsageStats).toBe(false)

    s.shareUsageStats = true
    await flushPromises()
    expect(localStorage.getItem(settingKey('shareUsageStats'))).toBe('true')
  })

  it('defaults stripIssueReference to true and persists/reads it', async () => {
    localStorage.setItem(settingKey('stripIssueReference'), 'false')
    const s = useSettingsStore()
    expect(s.stripIssueReference).toBe(true) // default before load
    await s.load()
    expect(s.stripIssueReference).toBe(false) // applied from storage

    s.stripIssueReference = true
    await flushPromises()
    expect(localStorage.getItem(settingKey('stripIssueReference'))).toBe('true')
  })

  it('defaults the work-goal pick to none and persists/reads it', async () => {
    localStorage.setItem(settingKey('workGoalId'), '"g4800"')
    const s = useSettingsStore()
    expect(s.workGoalId).toBeNull() // default before load
    await s.load()
    expect(s.workGoalId).toBe('g4800') // applied from storage

    s.workGoalId = 'g3600'
    await flushPromises()
    expect(localStorage.getItem(settingKey('workGoalId'))).toBe('"g3600"')
  })

  it('defaults the work-goal bar to catch-up and persists/reads the plain week', async () => {
    localStorage.setItem(settingKey('workGoalBar'), '"week"')
    const s = useSettingsStore()
    expect(s.workGoalBar).toBe('catchUp') // default before load
    await s.load()
    expect(s.workGoalBar).toBe('week') // applied from storage

    s.workGoalBar = 'catchUp'
    await flushPromises()
    expect(localStorage.getItem(settingKey('workGoalBar'))).toBe('"catchUp"')
  })

  it('defaults clientOrder to empty and persists/reads a saved order', async () => {
    localStorage.setItem(settingKey('clientOrder'), '["b","a","c"]')
    const s = useSettingsStore()
    expect(s.clientOrder).toEqual([]) // default before load
    await s.load()
    expect(s.clientOrder).toEqual(['b', 'a', 'c']) // applied from storage

    s.clientOrder = ['c', 'b', 'a']
    await flushPromises()
    expect(localStorage.getItem(settingKey('clientOrder'))).toBe('["c","b","a"]')
  })

  it('ignores a malformed stored clientOrder', async () => {
    localStorage.setItem(settingKey('clientOrder'), '{"not":"an array"}')
    const s = useSettingsStore()
    await s.load()
    expect(s.clientOrder).toEqual([])
  })

  it('defaults collapsedWorkspaceIds to empty and persists/reads a saved set', async () => {
    localStorage.setItem(settingKey('collapsedWorkspaceIds'), '["w2","w1"]')
    const s = useSettingsStore()
    expect(s.collapsedWorkspaceIds).toEqual([]) // default before load
    await s.load()
    expect(s.collapsedWorkspaceIds).toEqual(['w2', 'w1']) // applied from storage

    s.collapsedWorkspaceIds = ['w1']
    await flushPromises()
    expect(localStorage.getItem(settingKey('collapsedWorkspaceIds'))).toBe('["w1"]')
  })

  it('ignores a malformed stored collapsedWorkspaceIds', async () => {
    localStorage.setItem(settingKey('collapsedWorkspaceIds'), '{"not":"an array"}')
    const s = useSettingsStore()
    await s.load()
    expect(s.collapsedWorkspaceIds).toEqual([])
  })

  it('defaults workspaceOrder to empty and persists/reads a saved order', async () => {
    localStorage.setItem(settingKey('workspaceOrder'), '["w2","w1","w3"]')
    const s = useSettingsStore()
    expect(s.workspaceOrder).toEqual([]) // default before load
    await s.load()
    expect(s.workspaceOrder).toEqual(['w2', 'w1', 'w3']) // applied from storage

    s.workspaceOrder = ['w3', 'w1', 'w2']
    await flushPromises()
    expect(localStorage.getItem(settingKey('workspaceOrder'))).toBe('["w3","w1","w2"]')
  })

  it('ignores a malformed stored workspaceOrder', async () => {
    localStorage.setItem(settingKey('workspaceOrder'), '{"not":"an array"}')
    const s = useSettingsStore()
    await s.load()
    expect(s.workspaceOrder).toEqual([])
  })

  it("defaults the format settings to today's behaviour", () => {
    const s = useSettingsStore()
    expect(s.timeFormat).toBe('auto')
    expect(s.durationFormat).toBe('hm')
    expect(s.numberFormat).toBe('auto')
    expect(s.weekStart).toBe('monday')
  })

  it('load() reads stored format settings and ignores bad values', async () => {
    localStorage.setItem(settingKey('timeFormat'), '"12h"')
    localStorage.setItem(settingKey('durationFormat'), '"clock"')
    localStorage.setItem(settingKey('numberFormat'), '"garbage"')
    localStorage.setItem(settingKey('weekStart'), '"sunday"')
    const s = useSettingsStore()
    await s.load()
    expect(s.timeFormat).toBe('12h')
    expect(s.durationFormat).toBe('clock')
    expect(s.numberFormat).toBe('auto') // the bad value is dropped
    expect(s.weekStart).toBe('sunday')
  })

  it('persists format settings after load', async () => {
    const s = useSettingsStore()
    await s.load()
    s.timeFormat = '24h'
    s.durationFormat = 'decimal'
    s.numberFormat = 'de-CH'
    s.weekStart = 'sunday'
    await flushPromises()
    expect(localStorage.getItem(settingKey('timeFormat'))).toBe('"24h"')
    expect(localStorage.getItem(settingKey('durationFormat'))).toBe('"decimal"')
    expect(localStorage.getItem(settingKey('numberFormat'))).toBe('"de-CH"')
    expect(localStorage.getItem(settingKey('weekStart'))).toBe('"sunday"')
  })
})

describe('right panel width', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
  })

  it('defaults to 380', () => {
    expect(useSettingsStore().rightPanelWidth).toBe(380)
  })

  it('persists a change and reads it back', async () => {
    const settings = useSettingsStore()
    await settings.load()
    settings.rightPanelWidth = 420
    await flushPromises()

    setActivePinia(createPinia())
    const reloaded = useSettingsStore()
    await reloaded.load()
    expect(reloaded.rightPanelWidth).toBe(420)
  })

  it('ignores a persisted width below the minimum', async () => {
    localStorage.setItem(settingKey('rightPanelWidth'), JSON.stringify(10))
    const settings = useSettingsStore()
    await settings.load()
    expect(settings.rightPanelWidth).toBe(380)
  })

  it('keeps a wide persisted width — the ceiling is the window, not a constant', async () => {
    // stored on a wide monitor; SidePanel caps what it *shows* on a narrow one,
    // but the preference itself must survive the round trip
    localStorage.setItem(settingKey('rightPanelWidth'), JSON.stringify(1200))
    const settings = useSettingsStore()
    await settings.load()
    expect(settings.rightPanelWidth).toBe(1200)
  })
})
