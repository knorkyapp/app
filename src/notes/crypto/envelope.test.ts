// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { parseEnvelope, serialiseEnvelope, type NoteEnvelope } from './envelope'

const bytes = (length: number, fill = 0) =>
  btoa(String.fromCharCode(...new Array<number>(length).fill(fill)))
const salt = bytes(16, 1)
const nonce = bytes(12, 2)
const data = bytes(16, 3)
const good: NoteEnvelope = {
  v: 1,
  kdf: { name: 'argon2id', memoryKiB: 65536, passes: 3, lanes: 1, salt },
  cipher: 'aes-256-gcm',
  nonce,
  data,
}
const withKdf = (patch: object) => JSON.stringify({ ...good, kdf: { ...good.kdf, ...patch } })

describe('envelope', () => {
  it('round-trips', () => {
    expect(parseEnvelope(serialiseEnvelope(good))).toEqual(good)
  })

  it.each([
    ['not JSON', 'nope'],
    ['an array', '[]'],
    ['null', 'null'],
    ['a missing nonce', JSON.stringify({ ...good, nonce: undefined })],
    ['another cipher', JSON.stringify({ ...good, cipher: 'aes-128-gcm' })],
    ['another kdf', withKdf({ name: 'scrypt' })],
    ['an extra kdf key', withKdf({ extra: 1 })],
    ['memory below the range', withKdf({ memoryKiB: 8191 })],
    ['memory above the range', withKdf({ memoryKiB: 262145 })],
    ['passes 0', withKdf({ passes: 0 })],
    ['passes 11', withKdf({ passes: 11 })],
    ['lanes 0', withKdf({ lanes: 0 })],
    ['lanes 5', withKdf({ lanes: 5 })],
    ['a fractional setting', withKdf({ passes: 2.5 })],
    ['a string setting', withKdf({ passes: '3' })],
    ['a salt of 15 bytes', withKdf({ salt: bytes(15) })],
    ['a salt without padding', withKdf({ salt: salt.replace(/=+$/, '') })],
    ['a url-safe salt', withKdf({ salt: '-_-_-_-_-_-_-_-_-_-_-w==' })],
    ['a nonce of 13 bytes', JSON.stringify({ ...good, nonce: bytes(13) })],
    ['data of 15 bytes', JSON.stringify({ ...good, data: bytes(15) })],
    ['non-canonical padding bits', withKdf({ salt: salt.replace(/AQ==$/, 'AR==') })],
  ])('refuses %s', (_name, body) => {
    expect(parseEnvelope(body)).toBeNull()
  })

  it('accepts the range ends', () => {
    expect(parseEnvelope(withKdf({ memoryKiB: 8192, passes: 1, lanes: 1 }))).not.toBeNull()
    expect(parseEnvelope(withKdf({ memoryKiB: 262144, passes: 10, lanes: 4 }))).not.toBeNull()
  })
})
