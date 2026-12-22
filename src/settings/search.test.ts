import { describe, it, expect, afterEach, vi } from 'vitest'
import { i18n, type Locale } from '@/i18n'
import { normalize, searchSettings } from './search'

// Switches the shared i18n instance and hands back its `t`. Callers pass it
// straight into searchSettings, so the locale is set before any lookup runs.
function translator(locale: Locale): (key: string) => string {
  i18n.global.locale.value = locale
  return (key: string) => i18n.global.t(key)
}

const en = () => translator('en')
const de = () => translator('de')
const DESKTOP_DEV = { desktop: true, dev: true, telemetry: true, dashboard: true }

const initialLocale = i18n.global.locale.value
afterEach(() => {
  i18n.global.locale.value = initialLocale
})

describe('normalize', () => {
  it('lowercases and folds diacritics', () => {
    expect(normalize('Grün')).toBe('grun')
    expect(normalize('DARSTELLUNG')).toBe('darstellung')
  })
})

describe('searchSettings', () => {
  it('returns nothing for an empty or whitespace query', () => {
    for (const q of ['', '   ']) {
      const r = searchSettings(q, en(), DESKTOP_DEV)
      expect(r.entries.size).toBe(0)
      expect(r.sections.size).toBe(0)
    }
  })

  it('matches a label and reports its section', () => {
    const r = searchSettings('accent', en(), DESKTOP_DEV)
    expect([...r.entries]).toContain('accent')
    expect([...r.sections]).toContain('appearance')
  })

  it('matches text inside a description', () => {
    // only settings.idleDesc mentions "away"
    const r = searchSettings('away', en(), DESKTOP_DEV)
    expect([...r.entries]).toContain('idle-threshold')
    expect([...r.sections]).toContain('tracking')
  })

  it('ignores case', () => {
    expect([...searchSettings('ACCENT', en(), DESKTOP_DEV).entries]).toContain('accent')
  })

  it('finds the sevDesk token only while its feature switch is on', () => {
    vi.stubEnv('VITE_FEATURES', '')
    expect([...searchSettings('sevdesk', en(), DESKTOP_DEV).entries]).toEqual([])
    vi.stubEnv('VITE_FEATURES', 'invoiceTools')
    expect([...searchSettings('sevdesk', en(), DESKTOP_DEV).entries]).toContain('sevdesk-token')
  })

  it('matches a literal keyword that is never translated', () => {
    const r = searchSettings('nord', en(), DESKTOP_DEV)
    expect([...r.entries]).toContain('theme')
    expect([...r.sections]).toContain('appearance')
  })

  it('matches a translated keyword', () => {
    expect([...searchSettings('indigo', en(), DESKTOP_DEV).entries]).toContain('accent')
  })

  it('searches the active locale, folding diacritics', () => {
    // "Grün" is the German label for the green accent
    expect([...searchSettings('grun', de(), DESKTOP_DEV).entries]).toContain('accent')
    expect([...searchSettings('schriftart', de(), DESKTOP_DEV).entries]).toContain('font')
  })

  it('returns empty sets when nothing matches', () => {
    const r = searchSettings('zzzznotasetting', en(), DESKTOP_DEV)
    expect(r.entries.size).toBe(0)
    expect(r.sections.size).toBe(0)
  })

  it('hides a devOnly entry outside dev builds', () => {
    expect([
      ...searchSettings('rebuild', en(), {
        desktop: true,
        dev: true,
        telemetry: true,
        dashboard: true,
      }).entries,
    ]).toContain('rebuild-db')
    expect(
      searchSettings('rebuild', en(), {
        desktop: true,
        dev: false,
        telemetry: true,
        dashboard: true,
      }).entries.size,
    ).toBe(0)
  })

  it('hides the PostHog switches on a build that has nowhere to send', () => {
    const hits = (telemetry: boolean) => [
      ...searchSettings('posthog', en(), { desktop: true, dev: false, telemetry, dashboard: true })
        .entries,
    ]
    expect(hits(true)).toEqual(['share-usage', 'send-errors'])
    expect(hits(false)).toEqual([])
  })

  it('finds the dashboard switch only for an account that has the dashboard', () => {
    const hits = (dashboard: boolean) => [
      ...searchSettings('show dashboard', en(), { ...DESKTOP_DEV, dashboard }).entries,
    ]
    expect(hits(true)).toEqual(['show-dashboard'])
    expect(hits(false)).toEqual([])
  })

  it('hides a desktopOnly entry on the web', () => {
    expect([
      ...searchSettings('data file', en(), {
        desktop: true,
        dev: true,
        telemetry: true,
        dashboard: true,
      }).entries,
    ]).toContain('data-location')
    expect([
      ...searchSettings('data file', en(), {
        desktop: false,
        dev: true,
        telemetry: true,
        dashboard: true,
      }).entries,
    ]).not.toContain('data-location')
  })

  it('finds signing in on the web too', () => {
    const web = { desktop: false, dev: false, telemetry: true, dashboard: true }
    expect([...searchSettings('login', en(), web).entries]).toContain('sync-sign-in')
    expect([...searchSettings('login', en(), web).sections]).toContain('account')
  })
})
