import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import { settingKey } from '@/config/app'
import { previewSound } from '@/sound/soundEffects'
import { SOUNDS } from '@/sound/catalog'
import Sounds from './sounds.vue'

vi.mock('@/sound/soundEffects', () => ({ previewSound: vi.fn() }))

describe('Settings › Sounds', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(previewSound).mockClear()
  })

  function mountPage() {
    const pinia = createPinia()
    setActivePinia(pinia)
    return mount(Sounds, { global: { plugins: [pinia] } })
  }

  const select = (wrapper: ReturnType<typeof mountPage>, id: string) =>
    wrapper.find<HTMLSelectElement>(`[data-test="${id}"]`)

  it('offers Off and every sound, with Off picked by default', () => {
    const wrapper = mountPage()
    for (const id of ['sound-start', 'sound-done']) {
      const options = select(wrapper, id).findAll('option')
      expect(options.map((o) => o.element.value)).toEqual(['off', ...SOUNDS])
      expect(select(wrapper, id).element.value).toBe('off')
    }
  })

  it('cannot preview while a moment is off', () => {
    const wrapper = mountPage()
    const button = wrapper.find('[data-test="sound-start-preview"]')
    expect(button.attributes('disabled')).toBeDefined()
  })

  it('keeps the picked sound and plays it on picking', async () => {
    const wrapper = mountPage()
    const settings = useSettingsStore()
    await settings.load()
    await select(wrapper, 'sound-start').setValue('rise')
    await select(wrapper, 'sound-done').setValue('chime')
    expect(settings.startSound).toBe('rise')
    expect(settings.doneSound).toBe('chime')
    expect(vi.mocked(previewSound).mock.calls).toEqual([['rise'], ['chime']])
    await flushPromises()
    expect(localStorage.getItem(settingKey('startSound'))).toBe('"rise"')
    expect(localStorage.getItem(settingKey('doneSound'))).toBe('"chime"')
  })

  it('plays the picked sound again from its button', async () => {
    const wrapper = mountPage()
    useSettingsStore().doneSound = 'bong'
    await flushPromises()
    await wrapper.find('[data-test="sound-done-preview"]').trigger('click')
    expect(vi.mocked(previewSound).mock.calls).toEqual([['bong']])
  })

  it('reads a stored pick back and ignores one it does not know', async () => {
    localStorage.setItem(settingKey('startSound'), '"pop"')
    localStorage.setItem(settingKey('doneSound'), '"gone"')
    const wrapper = mountPage()
    await useSettingsStore().load()
    await flushPromises()
    expect(select(wrapper, 'sound-start').element.value).toBe('pop')
    expect(select(wrapper, 'sound-done').element.value).toBe('off')
  })
})
