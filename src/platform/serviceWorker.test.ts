// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const warn = vi.hoisted(() => vi.fn())
vi.mock('@/utils/log', () => ({ createLogger: () => ({ warn }) }))

import { registerServiceWorker, removeServiceWorker } from './serviceWorker'

const persist = vi.fn(async () => false)
const display = { installed: false }
const deleteCache = vi.fn(async () => true)

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal('navigator', { storage: { persist } })
  display.installed = false
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query === '(display-mode: standalone)' && display.installed,
  }))
  vi.stubGlobal('caches', { delete: deleteCache })
})
afterEach(() => vi.unstubAllGlobals())

const container = (parts: object) => parts as unknown as ServiceWorkerContainer

describe('registerServiceWorker', () => {
  it('registers it', async () => {
    const register = vi.fn(async () => ({}))
    await registerServiceWorker(container({ register }))
    expect(register).toHaveBeenCalledWith('/sw.js')
    expect(warn).not.toHaveBeenCalled()
  })

  // in a tab, Firefox would put a question in front of the person for it
  it('asks the browser to keep what is stored only as an installed app', async () => {
    const register = vi.fn(async () => ({}))
    await registerServiceWorker(container({ register }))
    expect(persist).not.toHaveBeenCalled()
    display.installed = true
    await registerServiceWorker(container({ register }))
    expect(persist).toHaveBeenCalledTimes(1)
  })

  it('does nothing where there is none, as on a page without HTTPS', async () => {
    display.installed = true
    await registerServiceWorker()
    expect(persist).not.toHaveBeenCalled()
  })

  it('logs a refusal: the app works without it', async () => {
    const register = vi.fn().mockRejectedValue(new Error('denied'))
    await registerServiceWorker(container({ register }))
    expect(warn).toHaveBeenCalledTimes(1)
  })
})

describe('removeServiceWorker', () => {
  it('unregisters it and deletes the files', async () => {
    const unregister = vi.fn(async () => true)
    await removeServiceWorker(container({ getRegistration: async () => ({ unregister }) }))
    expect(unregister).toHaveBeenCalled()
    expect(deleteCache).toHaveBeenCalledWith('app-files')
  })

  it('logs a failure: signing out goes on', async () => {
    const getRegistration = vi.fn().mockRejectedValue(new Error('denied'))
    await removeServiceWorker(container({ getRegistration }))
    expect(warn).toHaveBeenCalledTimes(1)
  })
})
