import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { setActivePinia, createPinia } from 'pinia'
import { useSettingsStore } from '@/stores/settings'
import { playSoundEffect, previewSoundEffect, REPEAT_GAP_MS } from './soundEffects'

let played: string[]
let playResult: () => Promise<void>

class FakeAudio {
  constructor(private readonly src: string) {}
  play(): Promise<void> {
    played.push(this.src)
    return playResult()
  }
}

// The module remembers when each effect last played; every test starts far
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

  it('plays nothing while the sounds are off, as they are by default', () => {
    playSoundEffect('start')
    playSoundEffect('done')
    expect(played).toEqual([])
  })

  it('plays the start file only when the start sound is on', () => {
    useSettingsStore().soundOnStart = true
    playSoundEffect('done')
    expect(played).toEqual([])
    playSoundEffect('start')
    expect(played).toHaveLength(1)
    expect(played[0]).toMatch(/task-start.*\.webm/)
  })

  it('plays the done file only when the done sound is on', () => {
    useSettingsStore().soundOnDone = true
    playSoundEffect('start')
    playSoundEffect('done')
    expect(played).toHaveLength(1)
    expect(played[0]).toMatch(/task-done.*\.webm/)
  })

  it('plays once for starts that come in one burst, again after the gap', () => {
    useSettingsStore().soundOnStart = true
    playSoundEffect('start')
    vi.advanceTimersByTime(REPEAT_GAP_MS - 1)
    playSoundEffect('start')
    expect(played).toHaveLength(1)
    vi.advanceTimersByTime(1)
    playSoundEffect('start')
    expect(played).toHaveLength(2)
  })

  it('previews an effect that is turned off', () => {
    previewSoundEffect('done')
    expect(played).toHaveLength(1)
  })

  it('warns, and does not throw, when the sound cannot play', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    playResult = () => Promise.reject(new Error('NotAllowedError'))
    useSettingsStore().soundOnDone = true
    expect(() => playSoundEffect('done')).not.toThrow()
    await vi.runAllTimersAsync()
    expect(warn).toHaveBeenCalledWith('could not play the done sound', expect.any(Error))
  })
})
