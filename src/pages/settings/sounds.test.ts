import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import { settingKey } from '@/config/app'
import { previewSoundEffect } from '@/sound/soundEffects'
import Sounds from './sounds.vue'

vi.mock('@/sound/soundEffects', () => ({ previewSoundEffect: vi.fn() }))

describe('Settings › Sounds', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(previewSoundEffect).mockClear()
  })
  afterEach(() => vi.restoreAllMocks())

  function mountPage() {
    const pinia = createPinia()
    setActivePinia(pinia)
    return mount(Sounds, { global: { plugins: [pinia] } })
  }

  it('shows both sounds turned off by default', () => {
    const wrapper = mountPage()
    const start = wrapper.find<HTMLInputElement>('[data-test="sound-start"]')
    const done = wrapper.find<HTMLInputElement>('[data-test="sound-done"]')
    expect(start.element.checked).toBe(false)
    expect(done.element.checked).toBe(false)
  })

  it('turns each sound on and keeps the choice', async () => {
    const wrapper = mountPage()
    const settings = useSettingsStore()
    await settings.load()
    await wrapper.find('[data-test="sound-start"]').setValue(true)
    expect(settings.soundOnStart).toBe(true)
    expect(settings.soundOnDone).toBe(false)
    await wrapper.find('[data-test="sound-done"]').setValue(true)
    expect(settings.soundOnDone).toBe(true)
    await flushPromises()
    expect(localStorage.getItem(settingKey('soundOnStart'))).toBe('true')
    expect(localStorage.getItem(settingKey('soundOnDone'))).toBe('true')
  })

  it('reads stored choices back', async () => {
    localStorage.setItem(settingKey('soundOnDone'), 'true')
    const wrapper = mountPage()
    await useSettingsStore().load()
    await flushPromises()
    expect(wrapper.find<HTMLInputElement>('[data-test="sound-start"]').element.checked).toBe(false)
    expect(wrapper.find<HTMLInputElement>('[data-test="sound-done"]').element.checked).toBe(true)
  })

  it('previews each sound with its own button', async () => {
    const wrapper = mountPage()
    await wrapper.find('[data-test="sound-start-preview"]').trigger('click')
    await wrapper.find('[data-test="sound-done-preview"]').trigger('click')
    expect(vi.mocked(previewSoundEffect).mock.calls).toEqual([['start'], ['done']])
  })
})
