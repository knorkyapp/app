/**
 * The stored body of an encrypted note: a JSON text that carries everything
 * but the password. The server checks the same shape with the same bounds, so
 * this reader is strict: exact keys, whole-number settings, canonical
 * standard base64 with padding.
 */
export interface NoteEnvelope {
  v: 1
  kdf: { name: 'argon2id'; memoryKiB: number; passes: number; lanes: number; salt: string }
  cipher: 'aes-256-gcm'
  nonce: string
  /** Ciphertext plus the 16-byte tag. All binary fields are standard base64 with padding. */
  data: string
}

const MEMORY_KIB = { min: 8192, max: 262144 }
const PASSES = { min: 1, max: 10 }
const LANES = { min: 1, max: 4 }
export const SALT_BYTES = 16
export const NONCE_BYTES = 12
const TAG_BYTES = 16

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Object.keys(value)
  return own.length === keys.length && keys.every((key) => Object.hasOwn(value, key))
}

function inRange(value: unknown, range: { min: number; max: number }): value is number {
  return Number.isInteger(value) && (value as number) >= range.min && (value as number) <= range.max
}

/** The number of bytes in a canonical base64 text, or -1 when the text is not canonical. */
function base64Length(value: unknown): number {
  if (typeof value !== 'string' || value.length % 4 !== 0 || !BASE64.test(value)) return -1
  try {
    return btoa(atob(value)) === value ? atob(value).length : -1
  } catch {
    return -1
  }
}

export function parseEnvelope(body: string): NoteEnvelope | null {
  let value: unknown
  try {
    value = JSON.parse(body)
  } catch {
    return null
  }
  if (!isRecord(value) || !hasExactKeys(value, ['v', 'kdf', 'cipher', 'nonce', 'data'])) return null
  const { v, kdf, cipher, nonce, data } = value
  if (v !== 1 || cipher !== 'aes-256-gcm') return null
  if (!isRecord(kdf) || !hasExactKeys(kdf, ['name', 'memoryKiB', 'passes', 'lanes', 'salt']))
    return null
  if (kdf.name !== 'argon2id') return null
  if (
    !inRange(kdf.memoryKiB, MEMORY_KIB) ||
    !inRange(kdf.passes, PASSES) ||
    !inRange(kdf.lanes, LANES)
  )
    return null
  if (base64Length(kdf.salt) !== SALT_BYTES || base64Length(nonce) !== NONCE_BYTES) return null
  if (base64Length(data) < TAG_BYTES) return null
  const parsed: NoteEnvelope = {
    v: 1,
    kdf: {
      name: 'argon2id',
      memoryKiB: kdf.memoryKiB,
      passes: kdf.passes,
      lanes: kdf.lanes,
      salt: kdf.salt as string,
    },
    cipher: 'aes-256-gcm',
    nonce: nonce as string,
    data: data as string,
  }
  // One written form only, so the server can hold exactly the same format.
  return serialiseEnvelope(parsed) === body ? parsed : null
}

export function serialiseEnvelope(e: NoteEnvelope): string {
  return JSON.stringify({
    v: e.v,
    kdf: {
      name: e.kdf.name,
      memoryKiB: e.kdf.memoryKiB,
      passes: e.kdf.passes,
      lanes: e.kdf.lanes,
      salt: e.kdf.salt,
    },
    cipher: e.cipher,
    nonce: e.nonce,
    data: e.data,
  })
}
