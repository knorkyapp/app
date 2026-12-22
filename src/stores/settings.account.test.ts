import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'
import { useSettingsStore } from './settings'
import { settingKey } from '@/config/app'
import { __setRepository } from '@/storage'
import { createMemoryAdapter } from '@/storage/memoryAdapter'
import type { Repository } from '@/storage/Repository'

// Breaks used to be switched on per device; now the account holds the switch,
// so the server (the AI assistant, the API) knows it too.
describe('settings that belong to the account', () => {
  let repo: Repository

  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    repo = createMemoryAdapter()
    __setRepository(repo)
  })

  afterEach(() => __setRepository(null))

  it('reads breaks from the account', async () => {
    await repo.setAccountSetting('breaks_enabled', true)
    const s = useSettingsStore()
    await s.loadAccountSettings()
    expect(s.breaksEnabled).toBe(true)
  })

  it("the account's value wins over the one this device kept", async () => {
    await repo.setAccountSetting('breaks_enabled', false)
    localStorage.setItem(settingKey('breaksEnabled'), 'true')
    const s = useSettingsStore()
    await s.loadAccountSettings()
    expect(s.breaksEnabled).toBe(false)
  })

  it("brings this device's old switch to the account once", async () => {
    localStorage.setItem(settingKey('breaksEnabled'), 'true')
    const s = useSettingsStore()
    await s.loadAccountSettings()
    expect(s.breaksEnabled).toBe(true)
    expect(await repo.getAccountSetting('breaks_enabled')).toBe(true)
  })

  it('off when never set, and writes nothing for it', async () => {
    const s = useSettingsStore()
    await s.loadAccountSettings()
    await flushPromises()
    expect(s.breaksEnabled).toBe(false)
    expect(await repo.getAccountSetting('breaks_enabled')).toBeNull()
  })

  it('a change after loading goes to the account', async () => {
    const s = useSettingsStore()
    await s.loadAccountSettings()
    s.breaksEnabled = true
    await flushPromises()
    expect(await repo.getAccountSetting('breaks_enabled')).toBe(true)
    s.breaksEnabled = false
    await flushPromises()
    expect(await repo.getAccountSetting('breaks_enabled')).toBe(false)
  })

  it('shows My Day and the dashboard until the account hides them', async () => {
    const s = useSettingsStore()
    await s.loadAccountSettings()
    expect([s.showMyDay, s.showDashboard]).toEqual([true, true])
    s.showMyDay = false
    s.showDashboard = false
    await flushPromises()
    expect(await repo.getAccountSetting('show_my_day')).toBe(false)
    expect(await repo.getAccountSetting('show_dashboard')).toBe(false)

    setActivePinia(createPinia()) // another device of the account
    const other = useSettingsStore()
    await other.loadAccountSettings()
    expect([other.showMyDay, other.showDashboard]).toEqual([false, false])
  })

  it('a change before loading is not written over what the account says', async () => {
    await repo.setAccountSetting('breaks_enabled', true)
    const s = useSettingsStore()
    s.breaksEnabled = false
    await flushPromises()
    expect(await repo.getAccountSetting('breaks_enabled')).toBe(true)
  })
})
