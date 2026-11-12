// @vitest-environment node
import 'fake-indexeddb/auto'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  CustomSoundError,
  MAX_CUSTOM_SOUND_BYTES,
  MAX_CUSTOM_SOUND_SECONDS,
  MAX_CUSTOM_SOUNDS,
  __forgetCustomSoundUrls,
  __setDurationProbe,
  addCustomSound,
  customSounds,
  removeCustomSound,
} from './customSound'
import { __resetCustomSoundDb, loadCustomSounds, storeCustomSound } from './customSoundStore'

const audioFile = (name = 'arbeit.mp3', bytes = 100) =>
  new File([new Uint8Array(bytes)], name, { type: 'audio/mpeg' })

async function problemOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p
    return null
  } catch (e) {
    return e instanceof CustomSoundError ? e.problem : 'other'
  }
}

const names = async (event: 'start' | 'done' | 'add') =>
  (await customSounds(event)).map((f) => f.name)

function deleteDb(): Promise<void> {
  return new Promise((resolve) => {
    const req = indexedDB.deleteDatabase('custom-sounds')
    req.onsuccess = req.onerror = req.onblocked = () => resolve()
  })
}

/**
 * The database as version 1 left it: one file per moment, keyed by the
 * moment. `keepOpen` holds the connection, as a tab on version 1 does.
 */
function seedVersion1(records: Record<string, unknown>, keepOpen = false): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('custom-sounds', 1)
    req.onupgradeneeded = () => req.result.createObjectStore('sounds')
    req.onsuccess = () => {
      const db = req.result
      const tx = db.transaction('sounds', 'readwrite')
      for (const [key, value] of Object.entries(records)) tx.objectStore('sounds').put(value, key)
      tx.oncomplete = () => {
        if (!keepOpen) db.close()
        resolve(db)
      }
      tx.onerror = () => reject(tx.error)
    }
    req.onerror = () => reject(req.error)
  })
}

let made: number
let revoked: string[]

describe('own sounds', () => {
  beforeEach(async () => {
    await __resetCustomSoundDb()
    await deleteDb()
    __forgetCustomSoundUrls()
    made = 0
    revoked = []
    // jsdom has no object URLs
    URL.createObjectURL = () => `blob:${++made}`
    URL.revokeObjectURL = (u: string) => void revoked.push(u)
    __setDurationProbe(async () => 1)
  })

  afterEach(() => vi.restoreAllMocks())

  it('keeps several files per moment, in the order added', async () => {
    const a = await addCustomSound('start', audioFile('a.mp3'))
    const b = await addCustomSound('start', audioFile('b.mp3'))
    expect(a.url).toBe('blob:1')
    expect(b.url).toBe('blob:2')
    expect(a.id).not.toBe(b.id)
    expect(await names('start')).toEqual(['a.mp3', 'b.mp3'])
    expect(await names('done')).toEqual([])
    const stored = await loadCustomSounds('start')
    expect(stored.map((s) => [s.id, s.type, s.bytes.byteLength])).toEqual([
      [a.id, 'audio/mpeg', 100],
      [b.id, 'audio/mpeg', 100],
    ])
  })

  it('keeps the moments apart', async () => {
    await addCustomSound('start', audioFile('s.mp3'))
    await addCustomSound('add', audioFile('n.mp3'))
    await addCustomSound('done', audioFile('d.mp3'))
    expect(await names('start')).toEqual(['s.mp3'])
    expect(await names('add')).toEqual(['n.mp3'])
    expect(await names('done')).toEqual(['d.mp3'])
  })

  it('reads the files back from the database in a new session', async () => {
    await addCustomSound('done', audioFile('a.mp3'))
    await addCustomSound('done', audioFile('b.mp3'))
    __forgetCustomSoundUrls()
    const files = await customSounds('done')
    expect(files.map((f) => f.name)).toEqual(['a.mp3', 'b.mp3'])
    expect(files.every((f) => f.url.startsWith('blob:'))).toBe(true)
  })

  it('makes one set of URLs for callers that ask at the same time', async () => {
    await addCustomSound('done', audioFile())
    __forgetCustomSoundUrls()
    const before = made
    const [one, two] = await Promise.all([customSounds('done'), customSounds('done')])
    expect(one).toBe(two)
    expect(made).toBe(before + 1)
  })

  it('refuses a file over the size limit without trying to play it', async () => {
    const probe = vi.fn(async () => 1)
    __setDurationProbe(probe)
    expect(
      await problemOf(addCustomSound('start', audioFile('big.mp3', MAX_CUSTOM_SOUND_BYTES + 1))),
    ).toBe('tooBig')
    expect(probe).not.toHaveBeenCalled()
    expect(await names('start')).toEqual([])
  })

  it('refuses a sound longer than the limit and lets go of its URL', async () => {
    __setDurationProbe(async () => MAX_CUSTOM_SOUND_SECONDS + 0.1)
    expect(await problemOf(addCustomSound('start', audioFile()))).toBe('tooLong')
    expect(await names('start')).toEqual([])
    expect(revoked).toEqual(['blob:1'])
  })

  it.each([
    ['cannot decode', () => Promise.reject(new Error('decode'))],
    ['has no duration', () => Promise.resolve(Number.NaN)],
    ['never ends', () => Promise.resolve(Number.POSITIVE_INFINITY)],
  ])('refuses a file the browser %s', async (_, probe) => {
    __setDurationProbe(probe)
    expect(await problemOf(addCustomSound('done', audioFile()))).toBe('unreadable')
    expect(await names('done')).toEqual([])
  })

  it('refuses a file past the most a moment holds, keeping the others', async () => {
    for (let i = 0; i < MAX_CUSTOM_SOUNDS; i++) await addCustomSound('add', audioFile(`${i}.mp3`))
    expect(await problemOf(addCustomSound('add', audioFile('one-more.mp3')))).toBe('tooMany')
    expect(await names('add')).toHaveLength(MAX_CUSTOM_SOUNDS)
    expect(await names('add')).not.toContain('one-more.mp3')
  })

  it('keeps the other files when one is refused', async () => {
    await addCustomSound('start', audioFile('old.mp3'))
    __setDurationProbe(async () => 60)
    await problemOf(addCustomSound('start', audioFile('long.mp3')))
    expect(await names('start')).toEqual(['old.mp3'])
  })

  it('removes one file, lets go of its URL and keeps the rest', async () => {
    const a = await addCustomSound('start', audioFile('a.mp3'))
    await addCustomSound('start', audioFile('b.mp3'))
    await removeCustomSound('start', a.id)
    expect(await names('start')).toEqual(['b.mp3'])
    expect(revoked).toEqual([a.url])
    __forgetCustomSoundUrls()
    expect(await names('start')).toEqual(['b.mp3'])
  })

  it('skips a stored record that is not a sound', async () => {
    await addCustomSound('start', audioFile('good.mp3'))
    await storeCustomSound('start', 'zz', { name: 'x', type: 'audio/mpeg' } as never)
    expect((await loadCustomSounds('start')).map((s) => s.name)).toEqual(['good.mp3'])
  })

  it('keeps the file each moment had before it could hold several', async () => {
    await __resetCustomSoundDb()
    await deleteDb()
    const bytes = new Uint8Array(7).buffer
    await seedVersion1({
      start: { name: 'arbeit.mp3', type: 'audio/mpeg', bytes },
      done: { name: 'ding.wav', type: 'audio/wav', bytes },
    })
    const [start] = await loadCustomSounds('start')
    expect(start).toMatchObject({ id: '0', name: 'arbeit.mp3', type: 'audio/mpeg' })
    expect(start.bytes.byteLength).toBe(7)
    expect((await loadCustomSounds('done')).map((s) => s.name)).toEqual(['ding.wav'])
    // a file added later sorts after the one kept from before
    await addCustomSound('start', audioFile('neu.mp3'))
    expect(await names('start')).toEqual(['arbeit.mp3', 'neu.mp3'])
    await removeCustomSound('start', '0')
    expect(await names('start')).toEqual(['neu.mp3'])
  })

  it('gives up, rather than wait, while a tab on the old version holds the database', async () => {
    await __resetCustomSoundDb()
    await deleteDb()
    const bytes = new Uint8Array(7).buffer
    const oldTab = await seedVersion1({ start: { name: 'a.mp3', type: 'audio/mpeg', bytes } }, true)
    await expect(loadCustomSounds('start')).rejects.toThrow(/another tab/)
    oldTab.close()
    expect((await loadCustomSounds('start')).map((s) => s.name)).toEqual(['a.mp3'])
  })

  it('lets a newer version in another tab upgrade', async () => {
    await loadCustomSounds('start')
    const upgraded = await new Promise<string>((resolve) => {
      const req = indexedDB.open('custom-sounds', 3)
      req.onblocked = () => resolve('blocked')
      req.onsuccess = () => {
        req.result.close()
        resolve('opened')
      }
    })
    expect(upgraded).toBe('opened')
  })

  it('removes a file without reading the others when none were read yet', async () => {
    const a = await addCustomSound('start', audioFile('a.mp3'))
    await addCustomSound('start', audioFile('b.mp3'))
    __forgetCustomSoundUrls()
    const before = made
    await removeCustomSound('start', a.id)
    expect(made).toBe(before)
    expect(await names('start')).toEqual(['b.mp3'])
  })
})
