import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import { settingKey } from '@/config/app'
import { previewCustomSound, previewSound } from '@/sound/soundEffects'
import {
  CustomSoundError,
  addCustomSound,
  customSounds,
  removeCustomSound,
  type CustomSoundFile,
} from '@/sound/customSound'
import { SOUNDS } from '@/sound/catalog'
import Sounds from './sounds.vue'

vi.mock('@/sound/soundEffects', () => ({
  previewSound: vi.fn(),
  previewCustomSound: vi.fn(async () => {}),
}))
vi.mock('@/sound/customSound', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/sound/customSound')>()),
  addCustomSound: vi.fn(),
  removeCustomSound: vi.fn(async () => {}),
  customSounds: vi.fn(async () => []),
}))

const kept = (...names: string[]): CustomSoundFile[] =>
  names.map((name) => ({ id: `id-${name}`, name, url: `blob:${name}` }))

describe('Settings › Sounds', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.clearAllMocks()
    vi.mocked(customSounds).mockResolvedValue([])
    vi.mocked(addCustomSound).mockImplementation(async (_, f) => kept(f.name)[0])
  })

  function mountPage() {
    const pinia = createPinia()
    setActivePinia(pinia)
    return mount(Sounds, { global: { plugins: [pinia] } })
  }
  type Page = ReturnType<typeof mountPage>

  const select = (wrapper: Page, id: string) =>
    wrapper.find<HTMLSelectElement>(`[data-test="${id}"]`)

  async function pickFiles(wrapper: Page, id: string, ...files: File[]) {
    const input = wrapper.find<HTMLInputElement>(`[data-test="${id}-input"]`)
    Object.defineProperty(input.element, 'files', { value: files, configurable: true })
    await input.trigger('change')
    await flushPromises()
  }

  const file = (name = 'arbeit.mp3') => new File(['x'], name, { type: 'audio/mpeg' })
  const shownNames = (wrapper: Page, id: string) =>
    wrapper.findAll(`[data-test="${id}-name"]`).map((n) => n.text())

  it('offers Off, every sound and own sounds, with Off picked by default', () => {
    const wrapper = mountPage()
    for (const id of ['sound-add', 'sound-start', 'sound-done']) {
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
    await select(wrapper, 'sound-add').setValue('pop')
    expect(settings.startSound).toBe('rise')
    expect(settings.doneSound).toBe('chime')
    expect(settings.addSound).toBe('pop')
    expect(vi.mocked(previewSound).mock.calls).toEqual([['rise'], ['chime'], ['pop']])
    await flushPromises()
    expect(localStorage.getItem(settingKey('startSound'))).toBe('"rise"')
    expect(localStorage.getItem(settingKey('doneSound'))).toBe('"chime"')
    expect(localStorage.getItem(settingKey('addSound'))).toBe('"pop"')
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
    localStorage.setItem(settingKey('addSound'), '"custom"')
    const wrapper = mountPage()
    await useSettingsStore().load()
    await flushPromises()
    expect(select(wrapper, 'sound-add').element.value).toBe('custom')
    expect(select(wrapper, 'sound-start').element.value).toBe('pop')
    expect(select(wrapper, 'sound-done').element.value).toBe('off')
  })

  describe('own sounds', () => {
    it('opens the file picker, for several files, when picked with none yet', async () => {
      const wrapper = mountPage()
      const input = wrapper.find<HTMLInputElement>('[data-test="sound-start-input"]')
      expect(input.attributes('multiple')).toBeDefined()
      const click = vi.spyOn(input.element, 'click').mockImplementation(() => {})
      await select(wrapper, 'sound-start').setValue('custom')
      expect(click).toHaveBeenCalledOnce()
      expect(wrapper.find('[data-test="sound-start-none"]').text()).toBe('No file chosen')
      expect(wrapper.find('[data-test="sound-start-choose"]').text()).toBe('Choose files…')
      expect(wrapper.find('[data-test="sound-start-preview"]').attributes('disabled')).toBeDefined()
    })

    it('waits for the stored files before deciding to open the picker', async () => {
      let release!: (files: CustomSoundFile[]) => void
      vi.mocked(customSounds).mockImplementation(
        (e) => new Promise((r) => (e === 'start' ? (release = r) : r([]))),
      )
      const wrapper = mountPage()
      const input = wrapper.find<HTMLInputElement>('[data-test="sound-start-input"]')
      const click = vi.spyOn(input.element, 'click').mockImplementation(() => {})
      await select(wrapper, 'sound-start').setValue('custom')
      release(kept('a.mp3'))
      await flushPromises()
      expect(click).not.toHaveBeenCalled()
      expect(vi.mocked(previewCustomSound).mock.calls).toEqual([['start']])
    })

    it('keeps several chosen files, lists them and plays the first', async () => {
      const wrapper = mountPage()
      await select(wrapper, 'sound-add').setValue('custom')
      await pickFiles(wrapper, 'sound-add', file('a.mp3'), file('b.mp3'))
      expect(vi.mocked(addCustomSound).mock.calls.map(([e, f]) => [e, f.name])).toEqual([
        ['add', 'a.mp3'],
        ['add', 'b.mp3'],
      ])
      expect(shownNames(wrapper, 'sound-add')).toEqual(['a.mp3', 'b.mp3'])
      expect(vi.mocked(previewCustomSound).mock.calls).toEqual([['add', 'id-a.mp3']])
      expect(wrapper.find('[data-test="sound-add-choose"]').text()).toBe('Add more…')
      expect(wrapper.find('[data-test="sound-add-preview"]').attributes('disabled')).toBeUndefined()
      expect(useSettingsStore().addSound).toBe('custom')
    })

    it('adds to the files kept earlier', async () => {
      vi.mocked(customSounds).mockImplementation(async (e) =>
        e === 'done' ? kept('ding.wav') : [],
      )
      const wrapper = mountPage()
      useSettingsStore().doneSound = 'custom'
      await flushPromises()
      expect(shownNames(wrapper, 'sound-done')).toEqual(['ding.wav'])
      await pickFiles(wrapper, 'sound-done', file('dong.wav'))
      expect(shownNames(wrapper, 'sound-done')).toEqual(['ding.wav', 'dong.wav'])
    })

    it('plays one file from its own button, and a random one from the row', async () => {
      vi.mocked(customSounds).mockResolvedValue(kept('a.mp3', 'b.mp3'))
      const wrapper = mountPage()
      useSettingsStore().startSound = 'custom'
      await flushPromises()
      await wrapper.findAll('[data-test="sound-start-play"]')[1].trigger('click')
      await wrapper.find('[data-test="sound-start-preview"]').trigger('click')
      expect(vi.mocked(previewCustomSound).mock.calls).toEqual([['start', 'id-b.mp3'], ['start']])
    })

    it.each([
      ['tooBig', 'big.mp3: The file is larger than 1 MB.'],
      ['tooLong', 'big.mp3: The sound is longer than 5 seconds.'],
      ['unreadable', 'big.mp3: This file cannot be played here.'],
      ['tooMany', 'big.mp3: There are already 10 sounds here.'],
    ] as const)('says which file was refused and why: %s', async (problem, message) => {
      vi.mocked(addCustomSound).mockRejectedValueOnce(new CustomSoundError(problem))
      const wrapper = mountPage()
      await select(wrapper, 'sound-done').setValue('custom')
      await pickFiles(wrapper, 'sound-done', file('big.mp3'), file('ok.mp3'))
      expect(wrapper.findAll('[data-test="sound-done-issue"]').map((i) => i.text())).toEqual([
        message,
      ])
      expect(shownNames(wrapper, 'sound-done')).toEqual(['ok.mp3'])
      expect(vi.mocked(previewCustomSound).mock.calls).toEqual([['done', 'id-ok.mp3']])
    })

    it('cannot add more once a moment holds the most it can', async () => {
      const ten = Array.from({ length: 10 }, (_, i) => `${i}.mp3`)
      vi.mocked(customSounds).mockResolvedValue(kept(...ten))
      const wrapper = mountPage()
      useSettingsStore().startSound = 'custom'
      await flushPromises()
      expect(wrapper.find('[data-test="sound-start-choose"]').attributes('disabled')).toBeDefined()
    })

    it('removes one file and keeps the moment on while others are left', async () => {
      vi.mocked(customSounds).mockResolvedValue(kept('a.mp3', 'b.mp3'))
      const wrapper = mountPage()
      useSettingsStore().startSound = 'custom'
      await flushPromises()
      await wrapper.findAll('[data-test="sound-start-remove"]')[0].trigger('click')
      await flushPromises()
      expect(removeCustomSound).toHaveBeenCalledWith('start', 'id-a.mp3')
      expect(shownNames(wrapper, 'sound-start')).toEqual(['b.mp3'])
      expect(useSettingsStore().startSound).toBe('custom')
    })

    it('turns the moment off when its last file is removed', async () => {
      vi.mocked(customSounds).mockResolvedValue(kept('a.mp3'))
      const wrapper = mountPage()
      useSettingsStore().startSound = 'custom'
      await flushPromises()
      await wrapper.find('[data-test="sound-start-remove"]').trigger('click')
      await flushPromises()
      expect(useSettingsStore().startSound).toBe('off')
    })

    it('says so, and keeps the file listed, when it cannot be removed', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      vi.mocked(customSounds).mockResolvedValue(kept('a.mp3'))
      vi.mocked(removeCustomSound).mockRejectedValueOnce(new Error('quota'))
      const wrapper = mountPage()
      useSettingsStore().startSound = 'custom'
      await flushPromises()
      await wrapper.find('[data-test="sound-start-remove"]').trigger('click')
      await flushPromises()
      expect(wrapper.find('[data-test="sound-start-issue"]').text()).toBe(
        'a.mp3: The sound could not be removed.',
      )
      expect(shownNames(wrapper, 'sound-start')).toEqual(['a.mp3'])
      expect(useSettingsStore().startSound).toBe('custom')
    })
  })
})
