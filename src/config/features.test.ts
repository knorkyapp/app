import { afterEach, describe, expect, it, vi } from 'vitest'
import { settingKey } from '@/config/app'
import { featureEnabled } from './features'
import { offeredProviders, providerFor } from '@/integrations/invoicing/registry'

afterEach(() => localStorage.clear())

describe('featureEnabled', () => {
  it('is off unless switched on', () => {
    vi.stubEnv('VITE_FEATURES', '')
    expect(featureEnabled('invoiceTools')).toBe(false)
  })

  it('is on in a build that names it', () => {
    vi.stubEnv('VITE_FEATURES', 'something, invoiceTools')
    expect(featureEnabled('invoiceTools')).toBe(true)
  })

  it('is on on a device that names it', () => {
    vi.stubEnv('VITE_FEATURES', '')
    localStorage.setItem(settingKey('features'), 'invoiceTools')
    expect(featureEnabled('invoiceTools')).toBe(true)
  })
})

describe('invoicing tools behind the switch', () => {
  it('offers only Lexware Office while the switch is off', () => {
    vi.stubEnv('VITE_FEATURES', '')
    expect(offeredProviders().map((p) => p.id)).toEqual(['lexware'])
    // an invoice another device sent there still has its tool
    expect(providerFor('sevdesk').name).toBe('sevDesk')
  })

  it('offers sevDesk and easybill once it is on', () => {
    vi.stubEnv('VITE_FEATURES', 'invoiceTools')
    expect(offeredProviders().map((p) => p.id)).toEqual(['lexware', 'sevdesk', 'easybill'])
  })
})
