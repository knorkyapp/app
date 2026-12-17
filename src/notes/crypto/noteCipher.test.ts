// @vitest-environment node
import { argon2id } from 'hash-wasm'
import { describe, expect, it } from 'vitest'
import serverFixture from '../../../server/tests/fixtures/note_envelope.json'
import { NOTE_TEXT_MAX_BYTES } from '../../domain/notes'
import { parseEnvelope, serialiseEnvelope } from './envelope'
import {
  createNoteKey,
  encryptNote,
  encryptionAvailable,
  openNote,
  UnreadableNote,
  WrongNotePassword,
} from './noteCipher'

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const unb64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

describe('noteCipher', () => {
  it('opens with the password and not with another', async () => {
    const body = await encryptNote(
      await createNoteKey('correct horse'),
      'Gr\u00fc\u00dfe \u{1F44B}',
    )
    expect((await openNote('correct horse', body)).text).toBe('Gr\u00fc\u00dfe \u{1F44B}')
    await expect(openNote('correct horsf', body)).rejects.toBeInstanceOf(WrongNotePassword)
  })

  it('opens the note the server tests store', async () => {
    const { password, text, body } = serverFixture
    expect((await openNote(password, body)).text).toBe(text)
  })

  it('never repeats a nonce or shows the text', async () => {
    const key = await createNoteKey('correct horse')
    const [a, b] = [await encryptNote(key, 'secret plan'), await encryptNote(key, 'secret plan')]
    expect(parseEnvelope(a)!.nonce).not.toBe(parseEnvelope(b)!.nonce)
    expect(parseEnvelope(a)!.kdf.salt).toBe(parseEnvelope(b)!.kdf.salt)
    expect(a).not.toContain('secret')
  })

  it('takes a composed and a decomposed u-umlaut as the same password', async () => {
    const body = await encryptNote(await createNoteKey('m\u00fcnchen1'), 'x')
    expect((await openNote('mu\u0308nchen1', body)).text).toBe('x')
  })

  it('keeps a leading byte order mark', async () => {
    const body = await encryptNote(await createNoteKey('correct horse'), '\uFEFFhello')
    expect((await openNote('correct horse', body)).text).toBe('\uFEFFhello')
  })

  it('treats an empty password as a wrong one', async () => {
    const body = await encryptNote(await createNoteKey('correct horse'), 'x')
    await expect(openNote('', body)).rejects.toBeInstanceOf(WrongNotePassword)
    await expect(createNoteKey('')).rejects.toBeInstanceOf(WrongNotePassword)
  })

  it('round-trips an empty note', async () => {
    const body = await encryptNote(await createNoteKey('correct horse'), '')
    expect((await openNote('correct horse', body)).text).toBe('')
  })

  it('writes the agreed settings', async () => {
    const env = parseEnvelope(await encryptNote(await createNoteKey('correct horse'), 'x'))!
    expect(env.v).toBe(1)
    expect(env.cipher).toBe('aes-256-gcm')
    expect(env.kdf).toMatchObject({ name: 'argon2id', memoryKiB: 65536, passes: 3, lanes: 1 })
    expect(unb64(env.kdf.salt)).toHaveLength(16)
    expect(unb64(env.nonce)).toHaveLength(12)
  })

  it('refuses changed data', async () => {
    const env = parseEnvelope(await encryptNote(await createNoteKey('correct horse'), 'hello'))!
    const data = unb64(env.data)
    data[0] ^= 1
    const body = serialiseEnvelope({ ...env, data: b64(data) })
    await expect(openNote('correct horse', body)).rejects.toBeInstanceOf(WrongNotePassword)
  })

  it('binds the settings as additional data', async () => {
    const env = parseEnvelope(await encryptNote(await createNoteKey('correct horse'), 'hello'))!
    const raw = await argon2id({
      password: 'correct horse',
      salt: unb64(env.kdf.salt),
      parallelism: env.kdf.lanes,
      iterations: env.kdf.passes,
      memorySize: env.kdf.memoryKiB,
      hashLength: 32,
      outputType: 'binary',
    })
    const key = await crypto.subtle.importKey('raw', raw.slice(), 'AES-GCM', false, ['decrypt'])
    const iv = unb64(env.nonce)
    const data = unb64(env.data)
    const aad = (passes: number) =>
      new TextEncoder().encode(
        JSON.stringify([
          env.v,
          env.kdf.name,
          env.kdf.memoryKiB,
          passes,
          env.kdf.lanes,
          env.kdf.salt,
          env.cipher,
        ]),
      )
    // The key is right, so only the additional data can make these fail.
    await expect(crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, data)).rejects.toBeDefined()
    await expect(
      crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad(4) }, key, data),
    ).rejects.toBeDefined()
    const ok = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aad(env.kdf.passes) },
      key,
      data,
    )
    expect(new TextDecoder().decode(ok)).toBe('hello')
  })

  it('reads no plain text, no v2, no extra key, no 1 GiB memory', async () => {
    const env = parseEnvelope(await encryptNote(await createNoteKey('correct horse'), 'x'))!
    const bodies = [
      'just some text',
      JSON.stringify({ ...env, v: 2 }),
      JSON.stringify({ ...env, extra: 1 }),
      JSON.stringify({ ...env, kdf: { ...env.kdf, memoryKiB: 1024 * 1024 } }),
    ]
    for (const body of bodies) {
      expect(parseEnvelope(body)).toBeNull()
      await expect(openNote('correct horse', body)).rejects.toBeInstanceOf(UnreadableNote)
    }
  })

  it('refuses more text than the limit and keeps messages free of secrets', async () => {
    const key = await createNoteKey('correct horse')
    await expect(encryptNote(key, 'a'.repeat(NOTE_TEXT_MAX_BYTES + 1))).rejects.toThrow()
    await expect(encryptNote(key, 'a'.repeat(NOTE_TEXT_MAX_BYTES))).resolves.toBeTypeOf('string')
    const body = await encryptNote(key, 'x')
    const failure = await openNote('hunter2hunter2', body).catch((e: Error) => e)
    expect((failure as Error).message).not.toContain('hunter2')
    expect((failure as Error).message).not.toContain(body)
  })

  it('reports that encryption is available here', () => {
    expect(encryptionAvailable()).toBe(true)
  })
})
