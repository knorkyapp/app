import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import { __setRepository, getRepository } from '@/storage'
import { useAccountStore } from '@/stores/account'
import { useClientsStore } from '@/stores/clients'
import { useViewStore } from '@/stores/view'
import { installDemoSeed, seedFromUrl } from './installDemoSeed'

describe('__seedDemo', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    __setRepository(createMemoryAdapter())
    installDemoSeed()
  })
  afterEach(() => {
    delete window.__seedDemo
  })

  it('fills the app and opens the first client', async () => {
    await window.__seedDemo!()

    expect(useClientsStore().items.length).toBeGreaterThan(0)
    expect(useViewStore().selectedClientId).toBe(useClientsStore().items[0].id)
  })

  /** Signed in, the sample would sync into a real account. */
  it('refuses while signed in, unless forced', async () => {
    useAccountStore().account = { endpoint: 'x', subject: 'u', email: null, name: null }

    expect(await window.__seedDemo!()).toMatch(/force: true/)
    expect(await (await getRepository()).listClients()).toHaveLength(0)

    await window.__seedDemo!({ force: true })
    expect((await (await getRepository()).listClients()).length).toBeGreaterThan(0)
  })

  /** A phone has no console: `?seed` in the address does the same. */
  it('seeds from ?seed in the address, and takes it out again', async () => {
    window.history.replaceState(null, '', '/?seed#/')

    await seedFromUrl()

    expect((await (await getRepository()).listClients()).length).toBeGreaterThan(0)
    expect(window.location.search).toBe('')
    expect(window.location.hash).toBe('#/')
  })

  it('hands the size on from ?seed=large', async () => {
    const seed = vi.fn(async () => 'done')
    window.__seedDemo = seed
    window.history.replaceState(null, '', '/?seed=large')

    await seedFromUrl()

    expect(seed).toHaveBeenCalledWith({ size: 'large' })
    expect(window.location.search).toBe('')
  })

  it('does nothing without ?seed', async () => {
    window.history.replaceState(null, '', '/#/')

    await seedFromUrl()

    expect(await (await getRepository()).listClients()).toHaveLength(0)
  })
})
