import { describe, it, expect, beforeEach, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import { announce } from '@/a11y/announcer'
import { i18n } from '@/i18n'
import SoundMuteButton from './SoundMuteButton.vue'

vi.mock('@/a11y/announcer', () => ({ announce: vi.fn() }))

function mountButton() {
  const pinia = createPinia()
  setActivePinia(pinia)
  return mount(SoundMuteButton, { global: { plugins: [pinia] } })
}

const button = (w: ReturnType<typeof mountButton>) => w.find('[data-test="statusbar-mute"]')

describe('SoundMuteButton', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.mocked(announce).mockClear()
    i18n.global.locale.value = 'en'
  })

  it('is not there while every sound is off: there is nothing to mute', () => {
    const wrapper = mountButton()
    expect(button(wrapper).exists()).toBe(false)
  })

  it('mutes and unmutes the sounds, and says so', async () => {
    const wrapper = mountButton()
    const settings = useSettingsStore()
    settings.doneSound = 'chime'
    await wrapper.vm.$nextTick()

    const btn = button(wrapper)
    expect(btn.attributes('aria-pressed')).toBe('false')
    expect(btn.attributes('aria-label')).toBe('Mute sounds')

    await btn.trigger('click')
    expect(settings.soundsMuted).toBe(true)
    expect(btn.attributes('aria-pressed')).toBe('true')
    expect(btn.attributes('aria-label')).toBe('Turn sounds back on')
    expect(announce).toHaveBeenLastCalledWith('Sounds muted')

    await btn.trigger('click')
    expect(settings.soundsMuted).toBe(false)
    expect(announce).toHaveBeenLastCalledWith('Sounds on')
  })

  it('follows the setting when the command palette flips it', async () => {
    const wrapper = mountButton()
    const settings = useSettingsStore()
    settings.startSound = 'pop'
    settings.soundsMuted = true
    await wrapper.vm.$nextTick()
    expect(button(wrapper).attributes('aria-pressed')).toBe('true')
    expect(announce).toHaveBeenLastCalledWith('Sounds muted')
  })
})
