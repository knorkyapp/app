import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref, toRaw } from 'vue'
import { __setRepository } from '@/storage'
import { NOTE_TEXT_MAX_BYTES } from '@/domain/notes'
import { createNoteKey } from './crypto/noteCipher'
import { NOTE_RETRY_MS, dropPendingBodies, flushAllNotes, waitingNoteCount } from './pendingBodies'
import { control, holdCipher, seal, unseal } from './testing/fakeNoteCipher'
import { noteWorld, openPage, setVisibility } from './testing/noteHarness'
import {
  LockedDuringPasswordChange,
  NOTE_SAVE_DELAY_MS,
  NOTE_SAVE_MAX_WAIT_MS,
  NoteNotOpen,
} from './useNoteSession'

vi.mock('./crypto/noteCipher', async (original) => {
  const fake = await import('./testing/fakeNoteCipher')
  return {
    ...(await original<typeof import('./crypto/noteCipher')>()),
    createNoteKey: vi.fn(fake.createNoteKey),
    encryptNote: fake.encryptNote,
    openNote: fake.openNote,
  }
})

const PASSWORD = 'correct horse'

/**
 * Whether `text` is in what `value` holds, a few steps deep. Reads only
 * stored fields, never a getter: reading would refresh a cache.
 */
function holds(value: unknown, text: string, depth = 4, seen = new Set<object>()): boolean {
  if (typeof value === 'string') return value.includes(text)
  if (typeof value !== 'object' || value === null || depth === 0) return false
  const raw = toRaw(value)
  if (seen.has(raw)) return false
  seen.add(raw)
  return Reflect.ownKeys(raw).some((key) => {
    const field = Object.getOwnPropertyDescriptor(raw, key)
    return field !== undefined && 'value' in field && holds(field.value, text, depth - 1, seen)
  })
}
const settle = () => vi.advanceTimersByTimeAsync(0)

describe('an open note', () => {
  let w: Awaited<ReturnType<typeof noteWorld>>
  const pages: { leave: () => void }[] = []
  const logged: string[] = []

  function open(id: string) {
    const page = openPage(id)
    pages.push(page)
    return page
  }

  async function openEncrypted(text = 'secret') {
    const note = await w.addNote('encrypted', seal(PASSWORD, text))
    const page = open(note.id)
    await page.session.unlock(PASSWORD)
    return { note, ...page }
  }

  async function openNormal(text = 'plain') {
    const note = await w.addNote('normal', text)
    return { note, ...open(note.id) }
  }

  const stored = (id: string) => w.notes.items.find((n) => n.id === id)!

  beforeEach(async () => {
    vi.useFakeTimers()
    setVisibility('visible')
    logged.length = 0
    for (const level of ['info', 'warn', 'error'] as const) {
      vi.spyOn(console, level).mockImplementation((...args) => {
        logged.push(args.map(String).join(' '))
      })
    }
    w = await noteWorld()
  })

  afterEach(async () => {
    control.encryptFails = false
    for (const page of pages.splice(0)) page.leave()
    await settle()
    dropPendingBodies()
    __setRepository(null)
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  describe('opening', () => {
    it('starts open for a normal note and locked for an encrypted one', async () => {
      const normal = await openNormal()
      expect(normal.session.state.value).toBe('open')
      expect(normal.session.text.value).toBe('plain')

      const note = await w.addNote('encrypted', seal(PASSWORD, 'secret'))
      const { session } = open(note.id)
      expect(session.state.value).toBe('locked')
      expect(session.text.value).toBe('')
      await session.unlock(PASSWORD)
      expect(session.state.value).toBe('open')
      expect(session.text.value).toBe('secret')
    })

    it('says a password is wrong and stays locked, until the right one', async () => {
      const note = await w.addNote('encrypted', seal(PASSWORD, 'secret'))
      const { session } = open(note.id)
      await session.unlock('nope')
      expect(session.state.value).toBe('locked')
      expect(session.wrongPassword.value).toBe(true)
      await session.unlock(PASSWORD)
      expect(session.wrongPassword.value).toBe(false)
      expect(session.state.value).toBe('open')
    })

    it('cannot read a type or an envelope of a newer app', async () => {
      const note = await w.addNote('encrypted', seal(PASSWORD, 'secret'))
      w.notes.items = [{ ...note, body: '{"v":2}' }]
      const sealed = open(note.id).session
      await sealed.unlock(PASSWORD)
      expect(sealed.state.value).toBe('unreadable')
      w.notes.items = [{ ...note, type: 'drawing' }]
      const unknown = open(note.id).session
      await unknown.unlock(PASSWORD)
      expect(unknown.state.value).toBe('unreadable')
      expect(unknown.text.value).toBe('')
    })

    it('locking while the key is being made keeps the note locked', async () => {
      const note = await w.addNote('encrypted', seal(PASSWORD, 'secret'))
      const { session } = open(note.id)
      const letGo = holdCipher()
      const unlocking = session.unlock(PASSWORD)
      await settle()
      expect(session.state.value).toBe('unlocking')
      setVisibility('hidden')
      expect(session.state.value).toBe('locked')
      letGo()
      await unlocking
      expect(session.state.value).toBe('locked')
      expect(session.text.value).toBe('')
    })
  })

  describe('saving', () => {
    it('waits for a pause in the typing, but not for ever', async () => {
      const { session } = await openNormal()
      session.text.value = 'a'
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS - 1)
      expect(w.saves).toHaveLength(0)
      await vi.advanceTimersByTimeAsync(1)
      expect(w.saves.map((s) => s.body)).toEqual(['a'])

      for (let ms = 0; ms < NOTE_SAVE_MAX_WAIT_MS; ms += 1_000) {
        expect(w.saves).toHaveLength(1)
        session.text.value += 'b'
        await vi.advanceTimersByTimeAsync(1_000)
      }
      expect(w.saves).toHaveLength(2)
    })

    it('saves what was typed just before the tab was hidden', async () => {
      const { note, session } = await openEncrypted()
      session.text.value = 'secret and more'
      setVisibility('hidden')
      expect(session.text.value).toBe('')
      expect(session.state.value).toBe('locked')
      await settle()
      expect(unseal(stored(note.id).body).text).toBe('secret and more')
    })

    it('a normal note is saved when the page is hidden, and stays open', async () => {
      const { note, session } = await openNormal()
      session.text.value = 'typed'
      setVisibility('hidden')
      await settle()
      expect(stored(note.id).body).toBe('typed')
      expect(session.state.value).toBe('open')
      expect(session.text.value).toBe('typed')
      session.text.value = 'typed again'
      window.dispatchEvent(new Event('pagehide'))
      await settle()
      expect(stored(note.id).body).toBe('typed again')
    })

    it('is unsaved from typing until the text is handed over', async () => {
      const { session } = await openNormal()
      expect(session.unsaved.value).toBe(false)
      session.text.value = 'a'
      expect(session.unsaved.value).toBe(true)
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      expect(session.unsaved.value).toBe(false)
      session.text.value = 'ab'
      expect(session.unsaved.value).toBe(true)
      await session.flush()
      expect(session.unsaved.value).toBe(false)
    })

    it('names the newest stored revision of the text, for the copy a conflict makes', async () => {
      const { note, session } = await openNormal()
      expect(session.lastRev()).toBe(note.bodyRev)
      session.text.value = 'one'
      await session.flush()
      expect(session.lastRev()).toBe(w.saves.at(-1)!.rev)
      expect(session.lastRev()).not.toBe(note.bodyRev)
    })

    it("a second save is based on the first one's revision", async () => {
      const { note, session } = await openEncrypted()
      session.text.value = 'one'
      const first = session.flush()
      session.text.value = 'two'
      await Promise.all([first, session.flush()])
      session.text.value = 'three'
      await session.flush()
      expect(w.saves.length).toBeGreaterThan(1)
      expect(w.saves.map((s) => s.baseRev)).toEqual([
        note.bodyRev,
        ...w.saves.slice(0, -1).map((s) => s.rev),
      ])
      expect(unseal(stored(note.id).body).text).toBe('three')
    })

    it('unlocking and locking without a change writes nothing', async () => {
      const { session } = await openEncrypted()
      await session.flush()
      await session.lock()
      await session.unlock(PASSWORD)
      expect(session.text.value).toBe('secret')
      await session.lock()
      expect(w.saves).toHaveLength(0)
    })

    it('text over the limit is not taken and nothing is lost', async () => {
      const { note, session } = await openEncrypted()
      const most = 'ä'.repeat(NOTE_TEXT_MAX_BYTES / 2)
      session.text.value = most
      expect(session.tooLong.value).toBe(false)
      session.text.value = most + 'x'
      expect(session.tooLong.value).toBe(true)
      expect(session.text.value === most).toBe(true)
      session.text.value = 'short'
      expect(session.tooLong.value).toBe(false)
      session.text.value = most + 'x'
      await session.lock()
      expect(unseal(stored(note.id).body).text).toBe('short')
    })

    it('a text that cannot be encrypted stays open and is tried again', async () => {
      const { note, session } = await openEncrypted()
      control.encryptFails = true
      session.text.value = 'typed'
      await session.flush()
      expect(session.saveFailed.value).toBe(true)
      expect(session.text.value).toBe('typed')
      control.encryptFails = false
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_DELAY_MS)
      expect(unseal(stored(note.id).body).text).toBe('typed')
      expect(session.saveFailed.value).toBe(false)
    })

    it('logs no text, not even from an error that quotes it', async () => {
      const { session } = await openEncrypted()
      w.repo.saveNoteBody = async (_id, body) => {
        throw new Error(`could not write ${body}`)
      }
      session.text.value = 'typed'
      await session.lock()
      expect(logged.join('\n')).toContain('could not save a note')
      expect(logged.join('\n')).not.toContain('could not write')
    })
  })

  describe('locking and leaving', () => {
    it('shows no text as soon as lock is called, before the save is done', async () => {
      const { note, session } = await openEncrypted()
      session.text.value = 'changed'
      const letGo = holdCipher()
      const locking = session.lock()
      expect(session.text.value).toBe('')
      expect(session.state.value).toBe('locked')
      expect(session.saving.value).toBe(true)
      expect(w.saves).toHaveLength(0)
      letGo()
      await locking
      expect(session.saving.value).toBe(false)
      expect(unseal(stored(note.id).body).text).toBe('changed')
    })

    it('after lock nothing the session returns holds the text', async () => {
      const { session } = await openEncrypted('first words')
      session.text.value = 'typed words'
      // read, as a screen does, so that a cache would keep it
      expect(session.text.value).toBe('typed words')
      // the search finds a text a ref keeps
      expect(holds({ kept: ref('typed words') }, 'typed words')).toBe(true)
      await session.lock()
      expect(holds(session, 'typed words')).toBe(false)
      expect(holds(session, 'first words')).toBe(false)
    })

    it('takes no text while it is locked', async () => {
      const { session } = await openEncrypted()
      await session.lock()
      session.text.value = 'late'
      expect(session.text.value).toBe('')
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_MAX_WAIT_MS)
      expect(w.saves).toHaveLength(0)
    })

    it('keeps the encrypted body when the save fails and opens it next time', async () => {
      const { note, session } = await openEncrypted()
      w.world.failing = true
      session.text.value = 'not stored'
      await session.lock()
      expect(session.saveFailed.value).toBe(true)
      expect(unseal(stored(note.id).body).text).toBe('secret')
      expect(w.saves.map((s) => unseal(s.body).text)).toEqual(['not stored'])
      await session.unlock(PASSWORD)
      expect(session.text.value).toBe('not stored')
      expect(session.changedElsewhere.value).toBe(false)
      w.world.failing = false
      await vi.advanceTimersByTimeAsync(NOTE_RETRY_MS)
      expect(session.saveFailed.value).toBe(false)
      expect(unseal(stored(note.id).body).text).toBe('not stored')
    })

    it('opens the body still being encrypted, not the older stored one', async () => {
      const { session } = await openEncrypted()
      session.text.value = 'newest'
      const letGo = holdCipher()
      const locking = session.lock()
      const unlocking = session.unlock(PASSWORD)
      letGo()
      await Promise.all([locking, unlocking])
      expect(session.text.value).toBe('newest')
      expect(session.changedElsewhere.value).toBe(false)
    })

    it('unmounting saves and forgets the text', async () => {
      const { note, session, leave } = await openEncrypted()
      session.text.value = 'typed and left'
      leave()
      expect(session.text.value).toBe('')
      await settle()
      expect(unseal(stored(note.id).body).text).toBe('typed and left')
      setVisibility('hidden')
      await vi.advanceTimersByTimeAsync(NOTE_SAVE_MAX_WAIT_MS)
      expect(w.saves).toHaveLength(1)
      expect(vi.getTimerCount()).toBe(0)
    })

    it('showing another note saves the one before', async () => {
      const { note, session, shown } = await openNormal()
      const other = await w.addNote('normal', 'other')
      session.text.value = 'typed'
      shown.value = other.id
      expect(session.text.value).toBe('other')
      await settle()
      expect(stored(note.id).body).toBe('typed')
      expect(stored(other.id).body).toBe('other')
    })

    it('a body that could not be saved is still there after leaving the page and coming back', async () => {
      const first = await openNormal()
      w.world.failing = true
      first.session.text.value = 'kept'
      first.leave()
      await settle()
      const { session } = open(first.note.id)
      expect(session.text.value).toBe('kept')
      expect(session.saveFailed.value).toBe(true)

      const sealed = await openEncrypted()
      sealed.session.text.value = 'kept sealed'
      sealed.leave()
      await settle()
      const back = open(sealed.note.id).session
      await back.unlock(PASSWORD)
      expect(back.text.value).toBe('kept sealed')
    })

    it('a save after coming back waits for the retry and builds on it', async () => {
      const first = await openNormal()
      w.world.failing = true
      first.session.text.value = 'one'
      first.leave()
      await settle()
      const { session } = open(first.note.id)
      w.world.failing = false
      w.saves.length = 0
      // the retry is running when the new session saves
      const save = w.repo.saveNoteBody
      let letGo = () => {}
      w.repo.saveNoteBody = async (...args) => {
        await new Promise<void>((resolve) => (letGo = resolve))
        return save(...args)
      }
      await vi.advanceTimersByTimeAsync(NOTE_RETRY_MS)
      w.repo.saveNoteBody = save
      session.text.value = 'one two'
      const flushed = session.flush()
      await settle()
      expect(w.saves).toHaveLength(0)
      letGo()
      await flushed
      expect(w.saves.map((s) => [s.body, s.baseRev])).toEqual([
        ['one', first.note.bodyRev],
        ['one two', w.saves[0].rev],
      ])
      expect(session.changedElsewhere.value).toBe(false)
    })
  })

  describe('a change from elsewhere', () => {
    it('a change from another device does not replace open text', async () => {
      const { note, session } = await openNormal()
      session.text.value = 'mine'
      await w.changeElsewhere(note.id, 'theirs')
      expect(session.text.value).toBe('mine')
      expect(session.changedElsewhere.value).toBe(true)
      await session.flush()
      // the older revision tells the server that these are two texts
      expect(w.saves.at(-1)).toMatchObject({ body: 'mine', baseRev: note.bodyRev })
    })

    it('a normal note without changes of its own shows the new text', async () => {
      const { note, session } = await openNormal()
      const theirs = await w.changeElsewhere(note.id, 'theirs')
      expect(session.text.value).toBe('theirs')
      expect(session.changedElsewhere.value).toBe(false)
      session.text.value = 'theirs and mine'
      await session.flush()
      expect(w.saves.at(-1)!.baseRev).toBe(theirs.bodyRev)
    })

    it('does not replace a text that still waits to be stored', async () => {
      const { note, session } = await openNormal()
      w.world.failing = true
      session.text.value = 'mine'
      await session.flush()
      await w.changeElsewhere(note.id, 'theirs')
      expect(session.text.value).toBe('mine')
      expect(session.changedElsewhere.value).toBe(true)
    })

    it('counts input refused as too long as a change of its own', async () => {
      const { note, session } = await openNormal()
      session.text.value = 'x'.repeat(NOTE_TEXT_MAX_BYTES + 1)
      await w.changeElsewhere(note.id, 'theirs')
      expect(session.text.value).toBe('plain')
      expect(session.changedElsewhere.value).toBe(true)
    })

    it('an encrypted note keeps its text and its base, also without local changes', async () => {
      const { note, session } = await openEncrypted()
      await w.changeElsewhere(note.id, seal(PASSWORD, 'theirs'))
      expect(session.text.value).toBe('secret')
      expect(session.changedElsewhere.value).toBe(true)
      session.text.value = 'mine'
      await session.lock()
      expect(w.saves.map((s) => s.baseRev)).toEqual([note.bodyRev])
    })

    it('its own save coming back is not a change from elsewhere', async () => {
      const { session } = await openEncrypted()
      for (const text of ['one', 'two']) {
        session.text.value = text
        await session.flush()
        await w.notes.load()
        expect(session.changedElsewhere.value).toBe(false)
      }
      const normal = (await openNormal()).session
      normal.text.value = 'one'
      const flushed = normal.flush()
      normal.text.value = 'one and typed during the save'
      await flushed
      expect(normal.changedElsewhere.value).toBe(false)
      expect(normal.text.value).toBe('one and typed during the save')
      expect(w.saves).toHaveLength(3)
    })

    it('a note deleted elsewhere closes, and its text is not kept', async () => {
      const { note, session } = await openEncrypted()
      session.text.value = 'typed'
      await w.repo.deleteNote(note.id)
      await w.notes.load()
      expect(session.text.value).toBe('')
      await vi.advanceTimersByTimeAsync(NOTE_RETRY_MS)
      expect(w.saves).toHaveLength(1)
      expect(vi.getTimerCount()).toBe(0)
    })
  })

  describe('saving everything before quitting or signing out', () => {
    it('saves every open note and keeps it open, the encrypted one encrypted', async () => {
      const sealed = await openEncrypted()
      const normal = await openNormal()
      sealed.session.text.value = 'secret typed'
      normal.session.text.value = 'plain typed'
      await flushAllNotes()
      expect(unseal(stored(sealed.note.id).body).text).toBe('secret typed')
      expect(stored(normal.note.id).body).toBe('plain typed')
      expect(sealed.session.state.value).toBe('open')
      expect(sealed.session.text.value).toBe('secret typed')
      await flushAllNotes()
      expect(w.saves).toHaveLength(2)
    })

    it('tries a waiting body once more at once, and counts what still waits', async () => {
      const first = await openNormal()
      w.world.failing = true
      first.session.text.value = 'kept'
      first.leave()
      await settle()
      expect(waitingNoteCount()).toBe(1)
      await flushAllNotes()
      expect(w.saves).toHaveLength(2)
      expect(waitingNoteCount()).toBe(1)
      w.world.failing = false
      await flushAllNotes()
      expect(stored(first.note.id).body).toBe('kept')
      expect(waitingNoteCount()).toBe(0)
    })
  })

  describe('changing the password', () => {
    it('after a password change the old password no longer opens it', async () => {
      const { note, session } = await openEncrypted()
      await session.changePassword('battery staple')
      expect(unseal(stored(note.id).body)).toEqual({ password: 'battery staple', text: 'secret' })
      await session.lock()
      await session.unlock(PASSWORD)
      expect(session.wrongPassword.value).toBe(true)
      await session.unlock('battery staple')
      expect(session.text.value).toBe('secret')
    })

    it('waits under the new password when the save fails', async () => {
      const { session } = await openEncrypted()
      w.world.failing = true
      await session.changePassword('battery staple')
      expect(session.saveFailed.value).toBe(true)
      await session.lock()
      await session.unlock('battery staple')
      expect(session.text.value).toBe('secret')
    })

    it('a lock while the new key is made wins, and the change is refused', async () => {
      const { note, session } = await openEncrypted()
      session.text.value = 'typed'
      const letGo = holdCipher()
      const refused = expect(session.changePassword('battery staple')).rejects.toBeInstanceOf(
        LockedDuringPasswordChange,
      )
      const locking = session.lock()
      letGo()
      await Promise.all([refused, locking])
      expect(session.text.value).toBe('')
      expect(unseal(stored(note.id).body)).toEqual({ password: PASSWORD, text: 'typed' })
      await expect(session.changePassword('x')).rejects.toBeInstanceOf(NoteNotOpen)
    })

    it('passes on that a key could not be made, and the note stays open', async () => {
      const { session } = await openEncrypted()
      vi.mocked(createNoteKey).mockRejectedValueOnce(new Error('out of memory'))
      await expect(session.changePassword('battery staple')).rejects.toThrow('out of memory')
      expect(session.state.value).toBe('open')
      expect(session.text.value).toBe('secret')
    })
  })
})
