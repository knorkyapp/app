import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import { SOUNDS } from './catalog'
import {
  pickCustomSound,
  playSoundEffect,
  previewCustomSound,
  previewSound,
  soundUrl,
  REPEAT_GAP_MS,
} from './soundEffects'
import { customSounds, type CustomSoundFile } from './customSound'

vi.mock('./customSound', () => ({ customSounds: vi.fn(async () => []) }))

const own = (...ids: string[]): CustomSoundFile[] =>
  ids.map((id) => ({ id, name: `${id}.mp3`, url: `blob:${id}` }))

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

  it('plays nothing while every moment is off, as they are by default', () => {
    playSoundEffect('add')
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
    settings.addSound = 'glass'
    playSoundEffect('add')
    expect(played).toEqual([soundUrl('rise'), soundUrl('chime'), soundUrl('glass')])
  })

  it('plays nothing while muted, and the picked sound again once unmuted', async () => {
    vi.mocked(customSounds).mockResolvedValue(own('a'))
    const settings = useSettingsStore()
    settings.startSound = 'rise'
    settings.doneSound = 'custom'
    settings.soundsMuted = true
    playSoundEffect('start')
    playSoundEffect('done')
    await vi.runAllTimersAsync()
    expect(played).toEqual([])
    // the preview in Settings is asked for, so it still plays
    previewSound('chime')
    expect(played).toEqual([soundUrl('chime')])
    settings.soundsMuted = false
    vi.advanceTimersByTime(REPEAT_GAP_MS)
    playSoundEffect('start')
    expect(played).toEqual([soundUrl('chime'), soundUrl('rise')])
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
    vi.mocked(customSounds).mockImplementation(async (e) => (e === 'start' ? own('a') : []))
    const settings = useSettingsStore()
    settings.startSound = 'custom'
    settings.doneSound = 'custom'
    playSoundEffect('start')
    playSoundEffect('done') // picked, but no file kept: silent
    await vi.runAllTimersAsync()
    expect(played).toEqual(['blob:a'])
    await previewCustomSound('start')
    expect(played).toEqual(['blob:a', 'blob:a'])
  })

  it('plays a different own file each time, never one twice in a row', async () => {
    vi.mocked(customSounds).mockResolvedValue(own('a', 'b', 'c'))
    useSettingsStore().addSound = 'custom'
    for (let i = 0; i < 30; i++) {
      playSoundEffect('add')
      await vi.runAllTimersAsync()
      vi.advanceTimersByTime(REPEAT_GAP_MS)
    }
    expect(played).toHaveLength(30)
    expect(new Set(played)).toEqual(new Set(['blob:a', 'blob:b', 'blob:c']))
    for (let i = 1; i < played.length; i++) expect(played[i]).not.toBe(played[i - 1])
  })

  it('previews the own file asked for', async () => {
    vi.mocked(customSounds).mockResolvedValue(own('a', 'b'))
    await previewCustomSound('done', 'b')
    await previewCustomSound('done', 'b')
    await previewCustomSound('done', 'gone')
    expect(played).toEqual(['blob:b', 'blob:b'])
  })

  it('warns, and does not throw, when the own file cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(customSounds).mockRejectedValue(new Error('quota'))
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

describe('pickCustomSound', () => {
  const files = own('a', 'b', 'c')

  it('picks by the random number among all files the first time', () => {
    expect(pickCustomSound(files, undefined, () => 0)?.id).toBe('a')
    expect(pickCustomSound(files, undefined, () => 0.5)?.id).toBe('b')
    expect(pickCustomSound(files, undefined, () => 0.99)?.id).toBe('c')
  })

  it('leaves out the file played last', () => {
    expect(pickCustomSound(files, 'a', () => 0)?.id).toBe('b')
    expect(pickCustomSound(files, 'a', () => 0.99)?.id).toBe('c')
  })

  it('plays the only file again, and nothing when there is none', () => {
    expect(pickCustomSound(own('a'), 'a', () => 0)?.id).toBe('a')
    expect(pickCustomSound([], undefined, () => 0)).toBeUndefined()
  })
})
