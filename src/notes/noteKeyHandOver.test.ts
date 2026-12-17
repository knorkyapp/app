// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NoteKey } from './crypto/noteCipher'
import {
  NOTE_KEY_HANDOVER_MS,
  dropPendingBodies,
  handOverNoteKey,
  takeNoteKey,
} from './pendingBodies'

const key = { key: {} as CryptoKey, kdf: {} } as unknown as NoteKey

describe('the key a new note is handed over with', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => {
    dropPendingBodies()
    vi.useRealTimers()
  })

  it('is taken once, by the first one that asks', () => {
    handOverNoteKey('n1', key)
    expect(takeNoteKey('n2')).toBeNull()
    expect(takeNoteKey('n1')).toBe(key)
    expect(takeNoteKey('n1')).toBeNull()
  })

  it('is dropped when it is not taken within ten seconds', () => {
    handOverNoteKey('n1', key)
    vi.advanceTimersByTime(NOTE_KEY_HANDOVER_MS - 1)
    expect(takeNoteKey('n1')).toBe(key)
    handOverNoteKey('n2', key)
    vi.advanceTimersByTime(NOTE_KEY_HANDOVER_MS)
    expect(takeNoteKey('n2')).toBeNull()
  })

  it('is dropped with the waiting bodies, when signing out or wiping the data', () => {
    handOverNoteKey('n1', key)
    dropPendingBodies()
    expect(takeNoteKey('n1')).toBeNull()
  })
})
