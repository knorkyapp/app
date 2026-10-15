import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import { settingKey } from '@/config/app'
import { previewCustomSound, previewSound } from '@/sound/soundEffects'
import {
  CustomSoundError,
  customSoundName,
  removeCustomSound,
  saveCustomSound,
} from '@/sound/customSound'
import { SOUNDS } from '@/sound/catalog'
import Sounds from './sounds.vue'

vi.mock('@/sound/soundEffects', () => ({
  previewSound: vi.fn(),
  previewCustomSound: vi.fn(async () => {}),
}))
vi.mock('@/sound/customSound', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/sound/customSound')>()),
  saveCustomSound: vi.fn(async () => {}),
  removeCustomSound: vi.fn(async () => {}),
  customSoundName: vi.fn(async () => null),
}))

describe('Settings › Sounds', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    vi.mocked(customSoundName).mockResolvedValue(null)
  })

  function mountPage() {
    const pinia = createPinia()
    setActivePinia(pinia)
    return mount(Sounds, { global: { plugins: [pinia] } })
  }
  type Page = ReturnType<typeof mountPage>

  const select = (wrapper: Page, id: string) =>
    wrapper.find<HTMLSelectElement>(`[data-test="${id}"]`)

  async function pickFile(wrapper: Page, id: string, file: File) {
    const input = wrapper.find<HTMLInputElement>(`[data-test="${id}-input"]`)
    Object.defineProperty(input.element, 'files', { value: [file], configurable: true })
    await input.trigger('change')
    await flushPromises()
  }

  const file = (name = 'arbeit.mp3') => new File(['x'], name, { type: 'audio/mpeg' })

  it('offers Off, every sound and an own sound, with Off picked by default', () => {
    const wrapper = mountPage()
    for (const id of ['sound-start', 'sound-done']) {
      const options = select(wrapper, id).findAll('option')
      expect(options.map((o) => o.element.value)).toEqual(['off', ...SOUNDS, 'custom'])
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

  describe('own sound', () => {
    it('opens the file picker when picked with no file yet', async () => {
      const wrapper = mountPage()
      const input = wrapper.find<HTMLInputElement>('[data-test="sound-start-input"]')
      const click = vi.spyOn(input.element, 'click').mockImplementation(() => {})
      await select(wrapper, 'sound-start').setValue('custom')
      expect(click).toHaveBeenCalledOnce()
      expect(wrapper.find('[data-test="sound-start-file"]').text()).toBe('No file chosen')
      expect(wrapper.find('[data-test="sound-start-preview"]').attributes('disabled')).toBeDefined()
    })

    it('keeps a chosen file, shows its name and plays it', async () => {
      const wrapper = mountPage()
      await select(wrapper, 'sound-start').setValue('custom')
      await pickFile(wrapper, 'sound-start', file())
      expect(saveCustomSound).toHaveBeenCalledWith('start', expect.any(File))
      expect(previewCustomSound).toHaveBeenCalledWith('start')
      expect(wrapper.find('[data-test="sound-start-file"]').text()).toBe('arbeit.mp3')
      expect(wrapper.find('[data-test="sound-start-choose"]').text()).toBe('Replace…')
      expect(
        wrapper.find('[data-test="sound-start-preview"]').attributes('disabled'),
      ).toBeUndefined()
      expect(useSettingsStore().startSound).toBe('custom')
    })

    it('shows the name of a file kept earlier', async () => {
      vi.mocked(customSoundName).mockImplementation(async (e) => (e === 'done' ? 'ding.wav' : null))
      const wrapper = mountPage()
      useSettingsStore().doneSound = 'custom'
      await flushPromises()
      expect(wrapper.find('[data-test="sound-done-file"]').text()).toBe('ding.wav')
    })

    it.each([
      ['tooBig', 'The file is larger than 1 MB.'],
      ['tooLong', 'The sound is longer than 5 seconds.'],
      ['unreadable', 'This file cannot be played here.'],
    ] as const)('says why a file was refused: %s', async (problem, message) => {
      vi.mocked(saveCustomSound).mockRejectedValueOnce(new CustomSoundError(problem))
      const wrapper = mountPage()
      await select(wrapper, 'sound-done').setValue('custom')
      await pickFile(wrapper, 'sound-done', file())
      expect(wrapper.find('[data-test="sound-done-issue"]').text()).toBe(message)
      expect(wrapper.find('[data-test="sound-done-file"]').text()).toBe('No file chosen')
      expect(previewCustomSound).not.toHaveBeenCalled()
    })

    it('removes the file and turns the moment off', async () => {
      vi.mocked(customSoundName).mockResolvedValue('arbeit.mp3')
      const wrapper = mountPage()
      useSettingsStore().startSound = 'custom'
      await flushPromises()
      await wrapper.find('[data-test="sound-start-remove"]').trigger('click')
      await flushPromises()
      expect(removeCustomSound).toHaveBeenCalledWith('start')
      expect(useSettingsStore().startSound).toBe('off')
    })
  })
})
