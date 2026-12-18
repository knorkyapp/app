import { argon2id } from 'hash-wasm'
import { NOTE_TEXT_MAX_BYTES } from '../../domain/notes'
import {
  NONCE_BYTES,
  SALT_BYTES,
  parseEnvelope,
  serialiseEnvelope,
  type NoteEnvelope,
} from './envelope'

/**
 * Encrypts one note with its own password: Argon2id turns the password into a
 * key, AES-256-GCM seals the text. The header settings are bound as additional
 * data, so changing them breaks the note. No message here names a password,
 * a text or a body.
 */
export interface NoteKey {
  readonly key: CryptoKey
  readonly kdf: NoteEnvelope['kdf']
}

export class WrongNotePassword extends Error {
  constructor() {
    super('The password does not open this note.')
    this.name = 'WrongNotePassword'
  }
}

/** Not an envelope, or one written by a newer version. */
export class UnreadableNote extends Error {
  constructor() {
    super('This note cannot be read by this version of the app.')
    this.name = 'UnreadableNote'
  }
}

const NEW_KDF = { name: 'argon2id', memoryKiB: 65536, passes: 3, lanes: 1 } as const
const KEY_BYTES = 32
const CHUNK = 8192

export function encryptionAvailable(): boolean {
  return Boolean(globalThis.crypto?.subtle)
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
}

async function deriveKey(password: string, kdf: NoteEnvelope['kdf']): Promise<NoteKey> {
  if (password === '') throw new WrongNotePassword()
  let raw: Uint8Array | undefined
  let copy: Uint8Array<ArrayBuffer> | undefined
  try {
    raw = await argon2id({
      password: password.normalize('NFC'),
      salt: fromBase64(kdf.salt),
      parallelism: kdf.lanes,
      iterations: kdf.passes,
      memorySize: kdf.memoryKiB,
      hashLength: KEY_BYTES,
      outputType: 'binary',
    })
    copy = raw.slice()
    const key = await crypto.subtle.importKey('raw', copy, 'AES-GCM', false, ['encrypt', 'decrypt'])
    return { key, kdf }
  } finally {
    raw?.fill(0)
    copy?.fill(0)
  }
}

export async function createNoteKey(password: string): Promise<NoteKey> {
  const salt = toBase64(crypto.getRandomValues(new Uint8Array(SALT_BYTES)))
  return deriveKey(password, { ...NEW_KDF, salt })
}

function additionalData(e: Omit<NoteEnvelope, 'nonce' | 'data'>): Uint8Array<ArrayBuffer> {
  const { v, kdf, cipher } = e
  const header = [v, kdf.name, kdf.memoryKiB, kdf.passes, kdf.lanes, kdf.salt, cipher]
  return new TextEncoder().encode(JSON.stringify(header))
}

export async function encryptNote(key: NoteKey, text: string): Promise<string> {
  const plain = new TextEncoder().encode(text)
  if (plain.length > NOTE_TEXT_MAX_BYTES)
    throw new RangeError('The note text is too long to encrypt.')
  const header = { v: 1, kdf: key.kdf, cipher: 'aes-256-gcm' } as const
  const iv = crypto.getRandomValues(new Uint8Array(NONCE_BYTES))
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: additionalData(header) },
    key.key,
    plain,
  )
  return serialiseEnvelope({
    ...header,
    nonce: toBase64(iv),
    data: toBase64(new Uint8Array(sealed)),
  })
}

export async function openNote(
  password: string,
  body: string,
): Promise<{ key: NoteKey; text: string }> {
  const envelope = parseEnvelope(body)
  if (!envelope) throw new UnreadableNote()
  const key = await deriveKey(password, envelope.kdf)
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromBase64(envelope.nonce), additionalData: additionalData(envelope) },
      key.key,
      fromBase64(envelope.data),
    )
    return { key, text: new TextDecoder('utf-8', { ignoreBOM: true }).decode(plain) }
  } catch {
    throw new WrongNotePassword()
  }
}
