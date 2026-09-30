import { describe, it, expect, vi, afterEach } from 'vitest'
import { detectLocale } from './index'

describe('detectLocale', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('returns "de" for a German system language', () => {
    vi.stubGlobal('navigator', { language: 'de-DE' })
    expect(detectLocale()).toBe('de')
  })

  it('falls back to "en" for non-German languages', () => {
    vi.stubGlobal('navigator', { language: 'fr-FR' })
    expect(detectLocale()).toBe('en')
    vi.stubGlobal('navigator', { language: 'en-US' })
    expect(detectLocale()).toBe('en')
  })
})
