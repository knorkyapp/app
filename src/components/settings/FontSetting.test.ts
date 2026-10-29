import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { i18n } from '@/i18n'
import { useSettingsStore } from '@/stores/settings'
import FontSetting from './FontSetting.vue'

const invoke = vi.fn()
vi.mock('@tauri-apps/api/core', () => ({ invoke: (...a: unknown[]) => invoke(...a) }))
vi.mock('@/styles/fontLoader', async (orig) => ({
  ...(await orig<typeof import('@/styles/fontLoader')>()),
  loadFont: () => Promise.reject(new Error('offline')),
}))

function pretendDesktop(on: boolean): void {
  if (on) (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {}
  else delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__
}

function mountIt() {
  return mount(FontSetting, { global: { plugins: [i18n] } })
}

const options = (w: ReturnType<typeof mountIt>) =>
  w.findAll('[data-test="font"] option').map((o) => o.text())

describe('FontSetting', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    i18n.global.locale.value = 'en'
    invoke.mockReset()
  })
  afterEach(() => pretendDesktop(false))

  it('offers the built-in fonts, with the system ones in words, and no installed fonts on the web', () => {
    const w = mountIt()
    expect(options(w)).toEqual([
      'Iosevka',
      'Fira Code',
      'System (sans-serif)',
      'System (monospace)',
    ])
    expect(w.find('[data-test="font-show-installed"]').exists()).toBe(false)
  })

  it('on the desktop, lists the installed fonts only once asked, and picks one', async () => {
    pretendDesktop(true)
    invoke.mockResolvedValue(['Arial', 'Segoe UI'])
    const w = mountIt()
    expect(invoke).not.toHaveBeenCalled()

    await w.find('[data-test="font-show-installed"]').trigger('click')
    await flushPromises()
    expect(invoke).toHaveBeenCalledWith('list_system_fonts')
    expect(options(w)).toContain('Segoe UI')
    expect(w.find('[data-test="font-show-installed"]').exists()).toBe(false)

    await w.find('[data-test="font"]').setValue('system:Segoe UI')
    expect(useSettingsStore().font).toBe('system:Segoe UI')
  })

  it('keeps showing a chosen installed font before the list is loaded', () => {
    pretendDesktop(true)
    useSettingsStore().font = 'system:Segoe UI'
    const w = mountIt()
    expect(options(w)).toContain('Segoe UI')
    expect((w.find('[data-test="font"]').element as HTMLSelectElement).value).toBe(
      'system:Segoe UI',
    )
  })

  it('says when the font could not be downloaded, and tries again', async () => {
    const s = useSettingsStore()
    const w = mountIt()
    s.font = 'fira-code'
    await flushPromises()
    expect(w.find('[data-test="font-failed"]').text()).toContain('Could not download')
    const retry = vi.spyOn(s, 'retryFont')
    await w.find('[data-test="font-retry"]').trigger('click')
    expect(retry).toHaveBeenCalled()
  })
})
