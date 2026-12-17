import { afterEach, expect, it } from 'vitest'
import { __setRepository } from '@/storage'
import { createNoteKey, encryptNote } from './crypto/noteCipher'
import { noteWorld, openPage } from './testing/noteHarness'

afterEach(() => __setRepository(null))

it('unlocks, saves and locks with the real cipher, and opens what was typed', async () => {
  const w = await noteWorld()
  const key = await createNoteKey('correct horse')
  const note = await w.addNote('encrypted', await encryptNote(key, 'secret'))
  const { session, leave } = openPage(note.id)
  await session.unlock('correct horse')
  expect(session.text.value).toBe('secret')
  session.text.value = 'secret ü\n- [ ] more'
  await session.lock()
  expect(session.text.value).toBe('')
  expect(w.saves).toHaveLength(1)
  await session.unlock('wrong')
  expect(session.wrongPassword.value).toBe(true)
  await session.unlock('correct horse')
  expect(session.text.value).toBe('secret ü\n- [ ] more')
  leave()
}, 30_000)
