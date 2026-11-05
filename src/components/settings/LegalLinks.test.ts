import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { buildEnvName } from '@/config/app'
import { useSettingsStore } from '@/stores/settings'
import LegalLinks from './LegalLinks.vue'

const desktop = vi.hoisted(() => ({ on: false, opened: [] as string[] }))
vi.mock('@/storage', async (original) => ({
  ...(await original<typeof import('@/storage')>()),
  isTauri: () => desktop.on,
}))
vi.mock('@tauri-apps/plugin-opener', () => ({
  openUrl: async (url: string) => void desktop.opened.push(url),
}))

describe('LegalLinks', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    desktop.on = false
    desktop.opened = []
  })
  afterEach(() => vi.unstubAllEnvs())

  function hrefs(wrapper: ReturnType<typeof mount>) {
    return wrapper.findAll('a').map((a) => a.attributes('href'))
  }

  it('links to the pages in the language of the app', async () => {
    const settings = useSettingsStore()
    settings.locale = 'en'
    const wrapper = mount(LegalLinks)
    expect(hrefs(wrapper)).toEqual([
      'https://knorky.com/privacy/',
      'https://knorky.com/terms/',
      'https://knorky.com/impressum/',
    ])

    settings.locale = 'de'
    await wrapper.vm.$nextTick()
    expect(hrefs(wrapper)).toEqual([
      'https://knorky.com/datenschutz/',
      'https://knorky.com/agb/',
      'https://knorky.com/impressum/',
    ])
  })

  it('shows nothing in a build for another server', () => {
    vi.stubEnv(buildEnvName('LOGIN_URL'), 'https://auth.example.com/oidc')
    vi.stubEnv(buildEnvName('CLIENT_ID'), 'abc')
    vi.stubEnv(buildEnvName('API_URL'), 'https://api.example.com')
    expect(mount(LegalLinks).find('[data-test="legal-links"]').exists()).toBe(false)
  })

  it('hands the page to the system browser on the desktop', async () => {
    desktop.on = true
    useSettingsStore().locale = 'en'
    const wrapper = mount(LegalLinks)
    await wrapper.find('[data-test="legal-privacy"]').trigger('click')
    await vi.dynamicImportSettled()
    expect(desktop.opened).toEqual(['https://knorky.com/privacy/'])
  })
})
