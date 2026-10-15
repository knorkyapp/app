import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  CustomSoundError,
  MAX_CUSTOM_SOUND_BYTES,
  MAX_CUSTOM_SOUND_SECONDS,
  __forgetCustomSoundUrls,
  __setDurationProbe,
  customSoundName,
  customSoundUrl,
  removeCustomSound,
  saveCustomSound,
} from './customSound'
import { __resetCustomSoundDb, loadCustomSound, storeCustomSound } from './customSoundStore'

const audioFile = (bytes = 100, name = 'arbeit.mp3') =>
  new File([new Uint8Array(bytes)], name, { type: 'audio/mpeg' })

async function problemOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p
    return null
  } catch (e) {
    return e instanceof CustomSoundError ? e.problem : 'other'
  }
}

let made: number
let revoked: string[]

describe('own sounds', () => {
  beforeEach(async () => {
    await __resetCustomSoundDb()
    await new Promise<void>((resolve) => {
      const req = indexedDB.deleteDatabase('custom-sounds')
      req.onsuccess = req.onerror = req.onblocked = () => resolve()
    })
    __forgetCustomSoundUrls()
    made = 0
    revoked = []
    // jsdom has no object URLs
    URL.createObjectURL = () => `blob:${++made}`
    URL.revokeObjectURL = (u: string) => void revoked.push(u)
    __setDurationProbe(async () => 1)
  })

  afterEach(() => vi.restoreAllMocks())

  it('keeps a playable short file and gives back its name and URL', async () => {
    await saveCustomSound('start', audioFile())
    expect(await customSoundName('start')).toBe('arbeit.mp3')
    expect(await customSoundUrl('start')).toBe('blob:1')
    expect(await customSoundName('done')).toBeNull()
    expect(await customSoundUrl('done')).toBeNull()
    const stored = await loadCustomSound('start')
    expect(stored?.type).toBe('audio/mpeg')
    expect(stored?.bytes.byteLength).toBe(100)
  })

  it('reads the file back from the database in a new session', async () => {
    await saveCustomSound('done', audioFile())
    __forgetCustomSoundUrls()
    expect(await customSoundUrl('done')).toMatch(/^blob:/)
  })

  it('refuses a file over the size limit without trying to play it', async () => {
    const probe = vi.fn(async () => 1)
    __setDurationProbe(probe)
    expect(await problemOf(saveCustomSound('start', audioFile(MAX_CUSTOM_SOUND_BYTES + 1)))).toBe(
      'tooBig',
    )
    expect(probe).not.toHaveBeenCalled()
    expect(await customSoundName('start')).toBeNull()
  })

  it('refuses a sound longer than the limit', async () => {
    __setDurationProbe(async () => MAX_CUSTOM_SOUND_SECONDS + 0.1)
    expect(await problemOf(saveCustomSound('start', audioFile()))).toBe('tooLong')
    expect(await customSoundName('start')).toBeNull()
    expect(revoked).toEqual(['blob:1'])
  })

  it.each([
    ['cannot decode', () => Promise.reject(new Error('decode'))],
    ['has no duration', () => Promise.resolve(Number.NaN)],
    ['never ends', () => Promise.resolve(Number.POSITIVE_INFINITY)],
  ])('refuses a file the browser %s', async (_, probe) => {
    __setDurationProbe(probe)
    expect(await problemOf(saveCustomSound('done', audioFile()))).toBe('unreadable')
    expect(await customSoundName('done')).toBeNull()
  })

  it('keeps the old sound when a replacement is refused', async () => {
    await saveCustomSound('start', audioFile(100, 'old.mp3'))
    __setDurationProbe(async () => 60)
    await problemOf(saveCustomSound('start', audioFile(100, 'new.mp3')))
    expect(await customSoundName('start')).toBe('old.mp3')
    expect(await customSoundUrl('start')).toBe('blob:1')
  })

  it('replaces a sound and lets go of the old URL', async () => {
    await saveCustomSound('start', audioFile(100, 'old.mp3'))
    await saveCustomSound('start', audioFile(100, 'new.mp3'))
    expect(await customSoundName('start')).toBe('new.mp3')
    expect(await customSoundUrl('start')).toBe('blob:2')
    expect(revoked).toEqual(['blob:1'])
  })

  it('removes a sound', async () => {
    await saveCustomSound('start', audioFile())
    await removeCustomSound('start')
    expect(await customSoundName('start')).toBeNull()
    expect(await customSoundUrl('start')).toBeNull()
  })

  it('ignores a stored record that is not a sound', async () => {
    await storeCustomSound('start', { name: 'x', type: 'audio/mpeg' } as never)
    expect(await loadCustomSound('start')).toBeNull()
  })
})
