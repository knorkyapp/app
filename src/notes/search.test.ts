// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { Note } from '@/domain/notes'
import { seal } from './testing/fakeNoteCipher'
import { noteMatches } from './search'

function note(over: Partial<Note>): Note {
  return {
    id: 'n1',
    workspaceId: 'w1',
    clientId: null,
    projectId: null,
    type: 'normal',
    title: 'Call notes',
    body: 'We agreed on the budget.',
    bodyRev: 'r1',
    noteDate: '2026-12-17',
    conflictOf: null,
    pinned: false,
    color: null,
    createdAt: '2026-12-17T10:00:00.000Z',
    updatedAt: '2026-12-17T10:00:00.000Z',
    ...over,
  }
}

describe('noteMatches', () => {
  it('matches everything for an empty search', () => {
    expect(noteMatches(note({}), '')).toBe(true)
    expect(noteMatches(note({}), '   ')).toBe(true)
  })

  it('finds a normal note by its title or its text, ignoring case', () => {
    expect(noteMatches(note({}), 'CALL')).toBe(true)
    expect(noteMatches(note({}), 'budget')).toBe(true)
    expect(noteMatches(note({}), 'holiday')).toBe(false)
  })

  it('finds an encrypted note by its title, never by its envelope', () => {
    const body = seal('correct horse', 'the secret plan')
    const sealed = note({ type: 'encrypted', title: 'Plan', body })
    expect(noteMatches(sealed, 'plan')).toBe(true)
    // a string from inside the envelope: its cipher name, its header, its data
    expect(noteMatches(sealed, 'aes-256-gcm')).toBe(false)
    expect(noteMatches(sealed, 'argon2id')).toBe(false)
    expect(noteMatches(sealed, JSON.parse(body).data.slice(0, 10))).toBe(false)
  })

  it('searches the text as it reads, not the markup or link addresses', () => {
    const linked = note({ body: 'See the **budget** [plan](https://example.com/secret-path).' })
    expect(noteMatches(linked, 'budget')).toBe(true)
    expect(noteMatches(linked, 'plan')).toBe(true)
    expect(noteMatches(linked, 'https')).toBe(false)
    expect(noteMatches(linked, 'secret-path')).toBe(false)
    expect(noteMatches(linked, '**')).toBe(false)
  })

  it('searches only the title of a note of a type it does not know', () => {
    const odd = note({ type: 'drawing', title: 'Sketch', body: 'budget' })
    expect(noteMatches(odd, 'sketch')).toBe(true)
    expect(noteMatches(odd, 'budget')).toBe(false)
  })
})
