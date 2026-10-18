import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import { SOUNDS } from './catalog'
import {
  playSoundEffect,
  previewCustomSound,
  previewSound,
  soundUrl,
  REPEAT_GAP_MS,
} from './soundEffects'
import { customSoundUrl } from './customSound'

vi.mock('./customSound', () => ({ customSoundUrl: vi.fn() }))

let played: string[]
let playResult: () => Promise<void>

class FakeAudio {
  constructor(private readonly src: string) {}
  play(): Promise<void> {
    played.push(this.src)
    return playResult()
  }
}

// The module remembers when each moment last sounded; every test starts far
// enough after the one before for that memory not to matter.
let clock = 1_000_000

describe('soundEffects', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    localStorage.clear()
    played = []
    playResult = () => Promise.resolve()
    vi.stubGlobal('Audio', FakeAudio)
    vi.useFakeTimers()
    clock += 60_000
    vi.setSystemTime(clock)
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('has a file for every sound in the list', () => {
    for (const id of SOUNDS) expect(soundUrl(id), id).toMatch(new RegExp(`${id}.*\\.webm`))
  })

  it('plays nothing while both moments are off, as they are by default', () => {
    playSoundEffect('start')
    playSoundEffect('done')
    expect(played).toEqual([])
  })

  it('plays the sound picked for each moment', () => {
    const settings = useSettingsStore()
    settings.startSound = 'rise'
    playSoundEffect('done')
    expect(played).toEqual([])
    playSoundEffect('start')
    settings.doneSound = 'chime'
    playSoundEffect('done')
    expect(played).toEqual([soundUrl('rise'), soundUrl('chime')])
  })

  it('plays once for starts that come in one burst, again after the gap', () => {
    useSettingsStore().startSound = 'pop'
    playSoundEffect('start')
    vi.advanceTimersByTime(REPEAT_GAP_MS - 1)
    playSoundEffect('start')
    expect(played).toHaveLength(1)
    vi.advanceTimersByTime(1)
    playSoundEffect('start')
    expect(played).toHaveLength(2)
  })

  it("plays the moment's own file when one is picked", async () => {
    vi.mocked(customSoundUrl).mockImplementation(async (e) => (e === 'start' ? 'blob:own' : null))
    const settings = useSettingsStore()
    settings.startSound = 'custom'
    settings.doneSound = 'custom'
    playSoundEffect('start')
    playSoundEffect('done') // picked, but no file kept: silent
    await vi.runAllTimersAsync()
    expect(played).toEqual(['blob:own'])
    await previewCustomSound('start')
    expect(played).toEqual(['blob:own', 'blob:own'])
  })

  it('warns, and does not throw, when the own file cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(customSoundUrl).mockRejectedValue(new Error('quota'))
    useSettingsStore().startSound = 'custom'
    expect(() => playSoundEffect('start')).not.toThrow()
    await vi.runAllTimersAsync()
    expect(played).toEqual([])
    expect(warn).toHaveBeenCalledWith(
      'sound: could not read the own start sound',
      expect.any(Error),
    )
  })

  it('previews a sound that no moment uses', () => {
    previewSound('glass')
    expect(played).toEqual([soundUrl('glass')])
  })

  it('warns, and does not throw, when the sound cannot play', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    playResult = () => Promise.reject(new Error('NotAllowedError'))
    useSettingsStore().doneSound = 'bong'
    expect(() => playSoundEffect('done')).not.toThrow()
    await vi.runAllTimersAsync()
    expect(warn).toHaveBeenCalledWith('sound: could not play the bong sound', expect.any(Error))
  })
})
